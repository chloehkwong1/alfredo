import type { languages } from "monaco-editor";

// Monaco 0.57 ships no TOML and no ERB grammar; the legacy renderer highlights
// both. Token names are the ones Monaco's `vs` / `vs-dark` themes colour.

const toml: languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".toml",
  bareKey: /[A-Za-z0-9_-]+/,
  quotedKey: /"(?:[^"\\]|\\.)*"|'[^']*'/,
  key: /(?:@bareKey|@quotedKey)(?:[ \t]*\.[ \t]*(?:@bareKey|@quotedKey))*/,
  tokenizer: {
    root: [
      // [table] and [[array of tables]]. Only here, so a nested array that
      // starts a line inside a multi-line array is not taken for one.
      [/^[ \t]*\[\[?[ \t]*@key[ \t]*\]\]?/, "type"],
      { include: "@whitespaceAndComments" },
      { include: "@keyValue" },
    ],
    whitespaceAndComments: [
      [/[ \t\r\n]+/, ""],
      [/#.*$/, "comment"],
    ],
    keyValue: [
      [/@key(?=[ \t]*=)/, "key"],
      [/=/, "delimiter"],
      { include: "@values" },
    ],
    values: [
      [/\[/, "delimiter", "@array"],
      [/\{/, "delimiter", "@inlineTable"],
      [/,/, "delimiter"],
      [/"""/, "string", "@multiLineBasicString"],
      [/'''/, "string", "@multiLineLiteralString"],
      [/"(?:[^"\\]|\\.)*"/, "string"],
      [/"(?:[^"\\]|\\.)*$/, "string.invalid"], // unterminated: ends with its line
      [/'[^']*'/, "string"],
      // Dates and times before numbers: both start with digits.
      [/\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/, "number.date"],
      [/\d{2}:\d{2}:\d{2}(?:\.\d+)?/, "number.date"],
      [/(?:true|false)\b/, "keyword"],
      [/0x[0-9A-Fa-f_]+/, "number.hex"],
      [/0o[0-7_]+/, "number.octal"],
      [/0b[01_]+/, "number.binary"],
      [/[+-]?(?:inf|nan)\b/, "number.float"],
      [/[+-]?\d[\d_]*(?:\.\d[\d_]*)?[eE][+-]?\d[\d_]*/, "number.float"],
      [/[+-]?\d[\d_]*\.\d[\d_]*/, "number.float"],
      [/[+-]?\d[\d_]*/, "number"],
    ],
    array: [
      { include: "@whitespaceAndComments" },
      [/\]/, "delimiter", "@pop"],
      { include: "@values" },
    ],
    inlineTable: [
      { include: "@whitespaceAndComments" },
      [/\}/, "delimiter", "@pop"],
      { include: "@keyValue" },
    ],
    // A multi-line string may hold one or two quotes right before its closing three.
    multiLineBasicString: [
      [/"{3,5}/, "string", "@pop"],
      [/[^\\"]+/, "string"],
      [/\\./, "string.escape"],
      [/\\$/, "string.escape"], // line-ending backslash
      [/"/, "string"],
    ],
    multiLineLiteralString: [
      [/'{3,5}/, "string", "@pop"],
      [/[^']+/, "string"],
      [/'/, "string"],
    ],
  },
};

// Monaco's Ruby grammar pops its state stack at every word `end` and throws
// when the stack is already empty (`ruby.js`, the two `end` cases of `root`;
// `monarchLexer.js`, "trying to pop an empty stack"). It takes `shift.end`,
// `range.end` and an `end:` keyword argument for the end of a block, so an
// ordinary Rails file empties the stack and stops being coloured. So does
// `<% end %>` in an ERB file: its block was opened in an earlier tag. This is
// the same grammar started one state lower, so that an `end` always has
// something to pop. It is what `ruby` files use, and the language inside an
// ERB tag.
const RUBY_IN_ERB = "ruby-in-erb";

async function rubyStartedOneStateLower(): Promise<languages.IMonarchLanguage> {
  // @ts-expect-error Monaco ships no types for its grammar modules.
  const ruby: { language: languages.IMonarchLanguage } = await import("monaco-editor/languages/definitions/ruby/ruby.js");
  return {
    ...ruby.language,
    start: "erbTag",
    tokenizer: { ...ruby.language.tokenizer, erbTag: [["", "", "@root"]] },
  };
}

// ERB is HTML with Ruby islands. The HTML states follow Monaco's own template
// grammars (handlebars, razor): a cut-down copy of its HTML tokenizer that
// looks for the template's tags in every state.
const erb: languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: "",
  ignoreCase: true,
  tokenizer: {
    root: [
      { include: "@erbTags" },
      [/<!DOCTYPE/, "metatag.html", "@doctype"],
      [/<!--/, "comment.html", "@htmlComment"],
      [/(<)(script)(?![\w:-])/, ["delimiter.html", { token: "tag.html", next: "@scriptTag" }]],
      [/(<)(style)(?![\w:-])/, ["delimiter.html", { token: "tag.html", next: "@styleTag" }]],
      [/(<\/?)([\w:-]+)/, ["delimiter.html", { token: "tag.html", next: "@tag" }]],
      [/</, "delimiter.html"],
      [/[^<]+/, ""],
    ],

    // <% ruby %>, <%= ruby %>, <%== ruby %>, <%- ruby -%>, <%# comment %>, and
    // <%% for a literal "<%". Usable from any state that is not itself inside
    // an embedded language.
    erbTags: [
      [/<%%/, ""],
      [/<%#/, "comment.erb", "@erbComment"],
      [/<%(?:==?|-)?/, { token: "metatag.erb", next: "@erbRuby", nextEmbedded: RUBY_IN_ERB }],
    ],
    erbRuby: [[/-?%>/, { token: "metatag.erb", next: "@pop", nextEmbedded: "@pop" }]],
    erbComment: [
      [/-?%>/, "comment.erb", "@pop"],
      [/[^%-]+/, "comment.erb"],
      [/./, "comment.erb"],
    ],

    doctype: [
      { include: "@erbTags" },
      [/[^<>]+/, "metatag.content.html"],
      [/</, "metatag.content.html"],
      [/>/, "metatag.html", "@pop"],
    ],
    // ERB still runs inside an HTML comment.
    htmlComment: [
      { include: "@erbTags" },
      [/-->/, "comment.html", "@pop"],
      [/[^-<]+/, "comment.content.html"],
      [/./, "comment.content.html"],
    ],
    tag: [
      { include: "@attributes" },
      [/\/?>/, "delimiter.html", "@pop"],
    ],
    attributes: [
      { include: "@erbTags" },
      [/"/, "attribute.value", "@doubleQuotedValue"],
      [/'/, "attribute.value", "@singleQuotedValue"],
      [/[\w:.-]+/, "attribute.name"],
      [/=/, "delimiter"],
      [/[ \t\r\n]+/, ""],
    ],
    // Quoted values get their own states so `class="<%= … %>"` is an island too.
    doubleQuotedValue: [
      { include: "@erbTags" },
      [/"/, "attribute.value", "@pop"],
      [/[^"<]+/, "attribute.value"],
      [/</, "attribute.value"],
    ],
    singleQuotedValue: [
      { include: "@erbTags" },
      [/'/, "attribute.value", "@pop"],
      [/[^'<]+/, "attribute.value"],
      [/</, "attribute.value"],
    ],

    // <script> and <style>: attributes, then the body in its own language.
    scriptTag: [
      { include: "@attributes" },
      [/>/, { token: "delimiter.html", switchTo: "@body.script.javascript", nextEmbedded: "javascript" }],
    ],
    styleTag: [
      { include: "@attributes" },
      [/>/, { token: "delimiter.html", switchTo: "@body.style.css", nextEmbedded: "css" }],
    ],
    // $S2 is the tag, $S3 the language of its body. (Both lower case: with
    // `ignoreCase`, Monarch lower-cases whatever it substitutes for $Sn.)
    body: [
      ["<\\/$S2", { token: "@rematch", next: "@pop", nextEmbedded: "@pop" }],
      [/<%/, { token: "@rematch", switchTo: "@erbInBody.$S2.$S3", nextEmbedded: "@pop" }],
    ],

    // An ERB tag inside a script or style body. Monarch holds one embedded
    // language at a time and one action cannot both leave and enter one, so
    // the body's language is left at "<%" and entered again after "%>". The
    // closing "%>" is two tokens for the same reason: "%" leaves Ruby, ">"
    // enters the body's language.
    erbInBody: [
      [/<%%/, { token: "", switchTo: "@body.$S2.$S3", nextEmbedded: "$S3" }],
      [/<%#/, { token: "comment.erb", switchTo: "@erbCommentInBody.$S2.$S3" }],
      [/<%(?:==?|-)?/, { token: "metatag.erb", switchTo: "@erbRubyInBody.$S2.$S3", nextEmbedded: RUBY_IN_ERB }],
    ],
    erbCommentInBody: [
      [/-?%>/, { token: "comment.erb", switchTo: "@body.$S2.$S3", nextEmbedded: "$S3" }],
      [/[^%-]+/, "comment.erb"],
      [/./, "comment.erb"],
    ],
    erbRubyInBody: [
      [/-?%(?=>)/, { token: "metatag.erb", switchTo: "@erbRubyEndInBody.$S2.$S3", nextEmbedded: "@pop" }],
    ],
    erbRubyEndInBody: [
      [/>/, { token: "metatag.erb", switchTo: "@body.$S2.$S3", nextEmbedded: "$S3" }],
    ],
  },
};

/**
 * Give Monaco the two languages it lacks, and put its Ruby grammar on a start
 * state it cannot fall out of. Called once by `loadMonaco`, after Monaco has
 * registered its own grammars: a language's latest tokens provider replaces
 * the one before (`tokenizationRegistry.js`, `registerFactory`).
 */
export function registerGrammars(monacoLanguages: typeof languages): void {
  monacoLanguages.register({ id: "toml" });
  monacoLanguages.setMonarchTokensProvider("toml", toml);
  monacoLanguages.register({ id: "erb" });
  monacoLanguages.setMonarchTokensProvider("erb", erb);
  monacoLanguages.register({ id: RUBY_IN_ERB });
  monacoLanguages.registerTokensProviderFactory(RUBY_IN_ERB, { create: rubyStartedOneStateLower });
  // Every extension that `languages.ts` maps to `ruby`: rb, rake, gemspec.
  monacoLanguages.registerTokensProviderFactory("ruby", { create: rubyStartedOneStateLower });
}
