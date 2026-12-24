/**
 * npm run docs:api: writes docs/API.md from the source, so signatures and descriptions cannot drift from the code.
 * npm run docs:api -- --check: fails if the file is out of date, or if an exported function has no docstring or example.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import { EXAMPLES } from "./api-examples";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "docs/API.md");
const SECTIONS: [string, string, string][] = [
  ["Shared and browser modules", "frontend/lib", "Imported as `@/lib/...`."],
  ["Server modules", "frontend/lib/server", "Imported as `@/lib/server/...`, by route handlers only: they read files, secrets and the chain."],
  ["Components", "frontend/components", "React components. Props are the single parameter."],
  ["Analytics service", "services/analytics/src", ""],
];

function program(config: string) {
  const file = path.join(ROOT, config);
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, path.dirname(file));
  return ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
}

interface Entry {
  file: string;
  name: string;
  doc: string;
  params: [string, string][];
  returns: string;
}

function entriesOf(p: ts.Program): Entry[] {
  const checker = p.getTypeChecker();
  const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
  const show = (t: ts.Type, at: ts.Node) => checker.typeToString(t, at, flags).replace(/import\("[^"]+"\)\./g, "").replace(/\s+/g, " ");
  const out: Entry[] = [];
  for (const source of p.getSourceFiles()) {
    const file = path.relative(ROOT, source.fileName).replace(/\\/g, "/");
    if (source.isDeclarationFile || /node_modules|\.test\./.test(file) || !SECTIONS.some(([, dir]) => file.startsWith(`${dir}/`))) continue;
    const exported = checker.getSymbolAtLocation(source);
    for (const symbol of exported ? checker.getExportsOfModule(exported) : []) {
      const at = symbol.valueDeclaration;
      if (!at || at.getSourceFile() !== source) continue;
      const type = checker.getTypeOfSymbolAtLocation(symbol, at);
      const signature = type.getCallSignatures()[0] ?? (ts.isClassDeclaration(at) ? type.getConstructSignatures()[0] : undefined);
      if (!signature) continue;
      out.push({
        file,
        name: symbol.name,
        doc: ts.displayPartsToString(symbol.getDocumentationComment(checker)).replace(/\s*\n\s*(?!-)/g, " ").trim(),
        params: signature.parameters.map((s) => {
          const d = s.valueDeclaration as ts.ParameterDeclaration | undefined;
          const optional = d && (d.questionToken || d.initializer) ? "?" : "";
          const name = s.name.startsWith("__") ? "props" : s.name;
          return [`${name}${optional}`, show(checker.getTypeOfSymbolAtLocation(s, at), at)];
        }),
        returns: ts.isClassDeclaration(at) ? symbol.name : show(signature.getReturnType(), at),
      });
    }
  }
  return out;
}

const cell = (s: string) => `\`${s.replace(/\|/g, "\\|")}\``;

function render(entries: Entry[]) {
  const lines = ["# Module reference", "", "Generated from the source by `npm run docs:api` in `frontend/`. Do not edit. The HTTP API, the contracts and the canister are in the [README](../README.md#api-reference).", ""];
  for (const [title, dir, note] of SECTIONS) {
    const mine = entries.filter((e) => SECTIONS.filter(([, d]) => e.file.startsWith(`${d}/`)).sort((a, b) => b[1].length - a[1].length)[0][1] === dir);
    lines.push(`## ${title}`, "", ...(note ? [note, ""] : []));
    for (const file of [...new Set(mine.map((e) => e.file))].sort()) {
      lines.push(`### \`${file}\``, "");
      for (const e of mine.filter((x) => x.file === file)) {
        lines.push(`#### ${e.name}`, "", e.doc, "");
        if (e.params.length) lines.push("| Parameter | Type |", "| --- | --- |", ...e.params.map(([n, t]) => `| ${cell(n)} | ${cell(t)} |`), "");
        lines.push(`Returns \`${e.returns}\``, "", "```" + (e.file.startsWith("frontend/components") ? "tsx" : "ts"), EXAMPLES[`${e.file}#${e.name}`] ?? "", "```", "");
      }
    }
  }
  return lines.join("\n");
}

const entries = [...entriesOf(program("frontend/tsconfig.json")), ...entriesOf(program("services/analytics/tsconfig.json"))];
if (process.argv.includes("--list")) for (const e of entries) console.log(`${e.file}#${e.name} (${e.params.map((x) => x[0]).join(", ")})${e.doc ? "" : "  NO DOC"}`);
else {
  const keys = new Set(entries.map((e) => `${e.file}#${e.name}`));
  const problems = [
    ...entries.filter((e) => !e.doc).map((e) => `${e.file}: ${e.name} has no docstring`),
    ...entries.filter((e) => !EXAMPLES[`${e.file}#${e.name}`]).map((e) => `${e.file}: ${e.name} has no example in scripts/api-examples.ts`),
    ...Object.keys(EXAMPLES).filter((k) => !keys.has(k)).map((k) => `scripts/api-examples.ts: ${k} no longer exists`),
  ];
  const text = render(entries);
  if (process.argv.includes("--check") && (!fs.existsSync(OUT) || fs.readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") !== text)) problems.push("docs/API.md is out of date. Run `npm run docs:api`.");
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  if (!process.argv.includes("--check")) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, text);
  }
}
