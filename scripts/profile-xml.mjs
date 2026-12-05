// A deliberately small, non-networked XML adapter for the application's own
// uncompressed draw.io profile. This is not a general-purpose XML parser.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ELEMENTS = 16000;
const MAX_DEPTH = 64;
const NAME = /^[A-Za-z_][A-Za-z0-9_.-]*/;

function fail(message) {
  throw new Error(`Unsupported or malformed profile XML: ${message}`);
}

function legalCodePoint(n) {
  return n === 9 || n === 10 || n === 13 ||
    (n >= 0x20 && n <= 0xd7ff) ||
    (n >= 0xe000 && n <= 0xfffd) ||
    (n >= 0x10000 && n <= 0x10ffff);
}

function attributeValue(value) {
  if (value.includes("<")) fail("unescaped '<' in an attribute.");
  // XML 1.0 normalizes literal whitespace before character references.
  return value.replace(/[\t\n\r]/g, " ").replace(/&([^;]*);|&/g, (full, entity) => {
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (Object.hasOwn(named, entity || "")) return named[entity];
    let n;
    if (/^#[0-9]+$/.test(entity || "")) n = Number(entity.slice(1));
    else if (/^#x[0-9a-fA-F]+$/.test(entity || "")) n = Number.parseInt(entity.slice(2), 16);
    else fail("only standard XML entities and numeric character references are supported.");
    if (!legalCodePoint(n)) fail("invalid character reference.");
    return String.fromCodePoint(n);
  });
}

class Element {
  constructor(tagName, attributes = [], parentElement = null) {
    this.tagName = tagName;
    this.attributes = attributes;
    this.parentElement = parentElement;
    this.children = [];
  }
  getAttribute(name) {
    return this.attributes.find(a => a.name === name)?.value ?? null;
  }
  hasAttribute(name) {
    return this.attributes.some(a => a.name === name);
  }
  querySelectorAll(selector) {
    const names = new Set(selector.split(",").map(s => s.trim()));
    const result = [];
    const visit = element => {
      if (names.has("*") || names.has(element.tagName)) result.push(element);
      for (const child of element.children) visit(child);
    };
    for (const child of this.children) visit(child);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

export class ProfileDOMParser {
  parseFromString(input, mimeType) {
    if (mimeType !== "application/xml") fail("only application/xml is supported.");
    if (typeof input !== "string" || Buffer.byteLength(input, "utf8") > MAX_BYTES)
      fail("file exceeds the 2 MiB import limit.");
    for (const char of input)
      if (!legalCodePoint(char.codePointAt(0))) fail("invalid XML character.");
    let text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    if (text.startsWith("<?xml")) {
      const declaration = text.match(/^<\?xml\s+version=(["'])1\.0\1(?:\s+encoding=(["'])(?:UTF-8|utf-8)\2)?(?:\s+standalone=(["'])(?:yes|no)\3)?\s*\?>/);
      if (!declaration) fail("only an XML 1.0 UTF-8 declaration is supported.");
      text = text.slice(declaration[0].length);
    }
    const document = new Element("#document");
    const stack = [document];
    let position = 0, elements = 0, attributesTotal = 0;
    const skipSpace = () => {
      const match = text.slice(position).match(/^[ \t\n]+/);
      if (match) position += match[0].length;
      return Boolean(match);
    };
    const readName = () => {
      const match = text.slice(position).match(NAME);
      if (!match) fail("expected an unprefixed element or attribute name.");
      position += match[0].length;
      if (text[position] === ":" || match[0] === "xmlns") fail("namespaces are not supported.");
      return match[0];
    };
    while (position < text.length) {
      if (text.startsWith("<!--", position)) {
        const end = text.indexOf("-->", position + 4);
        const comment = text.slice(position + 4, end);
        if (end < 0 || comment.includes("--") || comment.endsWith("-")) fail("invalid comment.");
        position = end + 3;
        continue;
      }
      if (text[position] !== "<") {
        if (!skipSpace()) fail("text content, including compressed pages, is not supported.");
        continue;
      }
      if (text.startsWith("<!", position) || text.startsWith("<?", position))
        fail("DTDs, entities, CDATA and processing instructions are not supported.");
      if (text.startsWith("</", position)) {
        position += 2;
        const name = readName();
        skipSpace();
        if (text[position++] !== ">" || stack.length === 1 || stack.at(-1).tagName !== name)
          fail("mismatched closing element.");
        stack.pop();
        continue;
      }
      position++;
      const name = readName();
      const attributes = [], attributeNames = new Set();
      let selfClosing = false;
      while (position < text.length) {
        const separated = skipSpace();
        if (text.startsWith("/>", position)) { position += 2; selfClosing = true; break; }
        if (text[position] === ">") { position++; break; }
        if (!separated) fail("attributes must be separated by whitespace.");
        const attrName = readName();
        if (attributeNames.has(attrName)) fail("duplicate attribute.");
        attributeNames.add(attrName);
        if (attributeNames.size > 512 || ++attributesTotal > 100000) fail("too many attributes.");
        skipSpace();
        if (text[position++] !== "=") fail("expected '=' after an attribute name.");
        skipSpace();
        const quote = text[position++];
        if (quote !== '"' && quote !== "'") fail("attribute values must be quoted.");
        const end = text.indexOf(quote, position);
        if (end < 0) fail("unterminated attribute.");
        attributes.push({ name: attrName, value: attributeValue(text.slice(position, end)) });
        position = end + 1;
      }
      if (position > text.length || text[position - 1] !== ">") fail("unterminated opening element.");
      if (++elements > MAX_ELEMENTS) fail("too many XML elements.");
      if (stack.length > MAX_DEPTH) fail("XML nesting exceeds 64 levels.");
      const parent = stack.at(-1);
      if (parent === document && document.children.length) fail("multiple document roots.");
      const element = new Element(name, attributes, parent === document ? null : parent);
      parent.children.push(element);
      if (!selfClosing) stack.push(element);
    }
    if (stack.length !== 1 || document.children.length !== 1) fail("incomplete document.");
    document.documentElement = document.children[0];
    return document;
  }
}
