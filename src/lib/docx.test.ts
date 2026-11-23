import { describe, expect, it } from "vitest";
import { crc32, utf8, zip } from "./zip";
import { bodyXml, buildDocx, type DocxImage } from "./docx";

const rels = () => new Map<string, string>();

describe("the zip a .docx is", () => {
  it("computes the CRC the format expects", () => {
    // The standard check value for "123456789".
    expect(crc32(utf8("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("writes the headers a reader looks for", async () => {
    const blob = zip([{ name: "hello.txt", data: utf8("hi") }], new Date(2026, 0, 2, 3, 4, 5));
    const b = new Uint8Array(await blob.arrayBuffer());
    const sig = (at: number) => new DataView(b.buffer).getUint32(at, true);
    expect(sig(0)).toBe(0x04034b50);                     // local file header
    expect(sig(b.length - 22)).toBe(0x06054b50);         // end of central directory
    expect(new DataView(b.buffer).getUint16(b.length - 12, true)).toBe(1); // one entry
    expect(new TextDecoder().decode(b).includes("hello.txt")).toBe(true);
  });

  it("keeps every entry's bytes intact", async () => {
    const data = new Uint8Array([0, 1, 2, 250, 251, 255]);
    const b = new Uint8Array(await zip([{ name: "a.bin", data }, { name: "b.bin", data: utf8("second") }]).arrayBuffer());
    expect([...b].join(",")).toContain([...data].join(","));
    expect(new TextDecoder().decode(b)).toContain("second");
  });
});

describe("a note as Word XML", () => {
  it("carries bold, italic, underline, strike and highlight", () => {
    const x = bodyXml("**b** *i* ++u++ ~~s~~ ==h==", [], rels());
    expect(x).toContain("<w:b/>");
    expect(x).toContain("<w:i/>");
    expect(x).toContain('<w:u w:val="single"/>');
    expect(x).toContain("<w:strike/>");
    expect(x).toContain('<w:highlight w:val="yellow"/>');
  });

  it("carries colour and size", () => {
    expect(bodyXml("[red]{red}", [], rels())).toContain('<w:color w:val="C0392B"/>');
    const huge = bodyXml("[big]{huge}", [], rels());
    expect(huge).toContain('<w:sz w:val="36"/>');
  });

  it("carries alignment, and stops at the closing fence", () => {
    const x = bodyXml("::: center\nmiddle\n:::\nafter", [], rels());
    expect(x).toContain('<w:jc w:val="center"/>');
    expect(x.split("<w:p>").filter(p => p.includes("after"))[0]).not.toContain("<w:jc");
  });

  it("writes headings larger and bold", () => {
    const x = bodyXml("# Title", [], rels());
    expect(x).toContain('<w:sz w:val="40"/>');
    expect(x).toContain("<w:b/>");
  });

  it("writes a real table with its header", () => {
    const x = bodyXml("| A | B |\n| --- | --- |\n| 1 | 2 |", [], rels());
    expect(x).toContain("<w:tbl>");
    expect((x.match(/<w:tr>/g) ?? []).length).toBe(2);
    expect(x).toContain("<w:tblBorders>");
    // Without a grid declaring the columns, readers drop all but the first.
    expect(x).toContain("<w:tblGrid>");
    expect((x.match(/<w:gridCol /g) ?? []).length).toBe(2);
    expect((x.match(/<w:tc>/g) ?? []).length).toBe(4);
  });

  it("writes lists with their markers", () => {
    const x = bodyXml("- one\n- two", [], rels());
    expect(x).toContain("•");
    expect(x).toContain('<w:ind w:left="360"/>');
    expect(bodyXml("1. one\n2. two", [], rels())).toContain("1. ");
    expect(bodyXml("- [x] done", [], rels())).toContain("☒");
  });

  it("turns a link into a real hyperlink with a relationship", () => {
    const r = rels();
    const x = bodyXml("[Anthropic](https://anthropic.com)", [], r);
    expect(x).toContain("<w:hyperlink");
    expect(r.get("https://anthropic.com")).toBeTruthy();
  });

  it("places a picture, and names it when the picture is missing", () => {
    const img: DocxImage = { id: "abc", bytes: new Uint8Array([1, 2]), mime: "image/png", width: 800, height: 600 };
    const placed = bodyXml("![Chart](file:abc)", [img], rels());
    expect(placed).toContain("<w:drawing>");
    expect(placed).toContain('r:embed="rImg0"');
    // 800px is 8.3in at 96dpi, wider than the 6.5in text column, so it is scaled to fit.
    expect(placed).toContain('cx="5943600"');
    expect(bodyXml("![Chart](file:gone)", [], rels())).toContain("Chart");
  });

  it("shrinks a picture too wide for the page, keeping its shape", () => {
    const wide: DocxImage = { id: "w", bytes: new Uint8Array([1]), mime: "image/jpeg", width: 4000, height: 2000 };
    const x = bodyXml("![](file:w)", [wide], rels());
    const cx = Number(/cx="(\d+)"/.exec(x)![1]);
    const cy = Number(/cy="(\d+)"/.exec(x)![1]);
    expect(cx).toBeLessThanOrEqual(5943600);
    expect(Math.abs(cx / cy - 2)).toBeLessThan(0.01);
  });

  it("escapes what would otherwise break the XML", () => {
    const x = bodyXml("5 < 6 & \"quoted\"", [], rels());
    expect(x).toContain("5 &lt; 6 &amp; &quot;quoted&quot;");
    expect(x).not.toContain("5 < 6");          // never the raw characters
    expect(x).not.toContain('&"');
  });

  it("never comes back empty", () => {
    expect(bodyXml("", [], rels())).toBe("<w:p/>");
  });
});

describe("the finished document", () => {
  it("has the parts Word opens", async () => {
    const blob = buildDocx("My note", "# Hello\n\nSome **words**.", []);
    const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
    for (const part of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/_rels/document.xml.rels"]) {
      expect(text).toContain(part);
    }
    expect(text).toContain("wordprocessingml");
    expect(blob.type).toContain("wordprocessingml.document");
  });

  it("declares a picture's type and includes its bytes", async () => {
    const img: DocxImage = { id: "a", bytes: utf8("PNGDATA"), mime: "image/png", width: 100, height: 50 };
    const text = new TextDecoder().decode(new Uint8Array(await buildDocx("T", "![x](file:a)", [img]).arrayBuffer()));
    expect(text).toContain('Extension="png"');
    expect(text).toContain("word/media/image0.png");
    expect(text).toContain("PNGDATA");
  });

  it("puts the title at the top", async () => {
    // "body" would match the <w:body> tag, so the text has to be something of its own.
    const text = new TextDecoder().decode(new Uint8Array(await buildDocx("The Title", "Afterwards", []).arrayBuffer()));
    expect(text.indexOf("The Title")).toBeLessThan(text.indexOf("Afterwards"));
  });
});
