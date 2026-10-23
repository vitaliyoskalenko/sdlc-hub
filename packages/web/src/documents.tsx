// The Documents tab: a feature's documents, read rendered, and edited by whoever keeps them ("Edits that need no
// LLM" in the specification). An edit is checked as it is typed: the server reads both texts and says what would
// stop the save, what to look at, and what the save would do to sign-offs and to the documents built on this one.

import { Fragment } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type EditAnalysis, type EditScope, type FeatureDetail, type Save } from "./api.ts";
import { frontMatter, renderMarkdown } from "./markdown.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { hubCmd, roleOf } from "./text.ts";
import { Cmd, names, Pill, RoleChip, useApp } from "./ui.tsx";
import { ValidateCard } from "./validate.tsx";
import { DesignCard } from "./design.tsx";

const SIGNOFF: Record<string, [string, string]> = { current: ["ok", "signed off"], stale: ["warn", "changed since sign-off"], none: ["mute", "no sign-off"] };

/** A markdown document, with its front matter as a short list above the text. */
export function MarkdownDoc({ text }: { text: string }) {
  const { front, body } = frontMatter(text);
  return (
    <>
      {front.length > 0 && (
        <div class="kv front" id="front-matter">
          {front.map(([k, v]) => (
            <Fragment key={k}>
              <span class="k">{k.replace(/_/g, " ")}</span>
              <span>{v}</span>
            </Fragment>
          ))}
        </div>
      )}
      <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }} />
    </>
  );
}

export function Documents({ slug, detail, params }: { slug: string; detail: FeatureDetail; params: URLSearchParams }) {
  const { go, version, savesEnabled, savesWhy } = useApp();
  const docs = detail.documents;
  const sel = docs.find((x) => x.path === params.get("doc")) ?? docs[0];
  // A document built on an older version of the spec, the flows or the data model (the contract is a folder).
  const needs = (path: string) => detail.state.rechecks.some((r) => !r.team && (r.file === `docs/features/${slug}/${path}` || `docs/features/${slug}/${path}`.startsWith(`${r.file}/`)));
  // The last document read, kept on the page while the next one loads, so the page keeps its height and does not jump.
  const [read, setRead] = useState<{ path: string; text: string | null } | undefined>(undefined);
  const [editing, setEditing] = useState<{ path: string; base: string } | undefined>(undefined);
  const edits = usePending(slug, "edit").filter((s) => s.meta?.["path"] === sel?.path);
  const text = read?.text;
  const stale = !!read && read.path !== sel?.path;
  useEffect(() => {
    if (!sel) return;
    let live = true;
    api.file(slug, sel.path).then((t) => live && setRead({ path: sel.path, text: t }));
    return () => {
      live = false;
    };
  }, [slug, sel?.path, version]);
  if (!sel) return <div class="lockbox">No documents yet. The spec appears here after step 1.</div>;
  const scope = sel.edit;
  const open = editing?.path === sel.path ? editing : undefined;
  return (
    <>
      <ValidateCard slug={slug} rechecks={detail.state.rechecks} />
      <div class="docgrid">
        <div class="doclist">
          {docs.map((x) => (
            <button type="button" key={x.path} class="docbtn" data-doc={x.path} aria-pressed={x.path === sel.path} onClick={() => go(`/features/${slug}/documents`, { doc: x.path })}>
              <span class="fn">{x.path}</span>
              <span class="row">
                <RoleChip role={x.owner} />
                {x.signoff !== "none" && <Pill kind={SIGNOFF[x.signoff]![0]}>{SIGNOFF[x.signoff]![1]}</Pill>}
                {needs(x.path) && <Pill kind="warn">needs validation</Pill>}
              </span>
            </button>
          ))}
        </div>
        <div class="card">
          <div class="row sp">
            <span class="mono">
              <b>
                docs/features/{slug}/{sel.path}
              </b>
            </span>
            <span class="row">
              <RoleChip role={sel.owner} text={`owner: ${roleOf(sel.owner).n}`} />
              {scope && scope.kind !== "none" && !open && (
                <button type="button" class="btn sm" id="doc-edit" disabled={!savesEnabled || typeof text !== "string" || stale || edits.some((s) => s.state === "pending")} onClick={() => setEditing({ path: sel.path, base: text! })}>
                  {scope.kind === "section" ? `Edit ${scope.heading.replace(/^#+\s*/, "")}` : "Edit"}
                </button>
              )}
            </span>
          </div>
          {edits.length > 0 && <PendingList saves={edits} />}
          {sel.path === "screens.md" && !open && <DesignCard detail={detail} />}
          {open && scope && scope.kind !== "none" ? (
            <DocumentEditor key={open.path} slug={slug} path={open.path} scope={scope} base={open.base} onClose={() => setEditing(undefined)} />
          ) : read === undefined ? (
            <p class="muted">Loading…</p>
          ) : text === null ? (
            <p class="muted">The file could not be read.</p>
          ) : read.path.endsWith(".md") ? (
            <div class={stale ? "stale" : undefined} aria-busy={stale}>
              <MarkdownDoc text={text!} />
            </div>
          ) : (
            <pre class={stale ? "stale" : undefined} aria-busy={stale}>{text}</pre>
          )}
          {!open && <EditNote scope={scope} enabled={savesEnabled} why={savesWhy} waiting={edits.some((s) => s.state === "pending")} />}
        </div>
      </div>
    </>
  );
}

/** Below a document: how it changes, and why the Edit button is off when it is. */
function EditNote({ scope, enabled, why, waiting }: { scope: EditScope | undefined; enabled: boolean; why: string | undefined; waiting: boolean }) {
  if (!scope) return <p class="reason">To change this document, run its owner's stage in the assistant.</p>;
  if (scope.kind === "none") return <p class="reason" id="doc-edit-why">{scope.why}. A change beyond the wording goes through the stage in the assistant.</p>;
  if (!enabled) return <p class="reason">{why ?? "This checkout has no remote to save to."}</p>;
  if (waiting) return <p class="reason">Your edit of this document is waiting to merge. Edit it again once it has.</p>;
  return (
    <p class="reason">
      {scope.kind === "section" ? `You may edit the section "${scope.heading}" here; the rest of the file is its owner's.` : "You may edit this document here."} Light edits only: a new story, criterion or screen, or a change of what is built, goes through the stage in the assistant.
    </p>
  );
}

// --- the editor

/** The body of a section that appears once, as the server cuts it: leading blank lines and trailing spaces trimmed. */
export function sectionText(text: string, heading: string): string {
  const lines = text.split("\n");
  const level = /^#+/.exec(heading)?.[0].length ?? 2;
  const atx = /^ {0,3}(#{1,6})(?:[ \t]+.*)?[ \t]*$/;
  let fence: string | null = null;
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i]!);
    if (f) {
      if (fence === null) fence = f[1]!;
      else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = atx.exec(lines[i]!.replace(/\r$/, ""));
    if (!h) continue;
    if (start < 0 && lines[i]!.trimEnd() === heading) start = i;
    else if (start >= 0 && h[1]!.length <= level) {
      end = i;
      break;
    }
  }
  if (start < 0) return "";
  const core = lines.slice(start + 1, end).join("\n").replace(/^\n+/, "").replace(/\s+$/, "");
  return core ? `${core}\n` : "";
}

/** The line of the whole file where an edited section's text starts, to place a finding in the editor. */
function sectionFirstLine(text: string, heading: string): number {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trimEnd() === heading);
  if (at < 0) return 1;
  let i = at + 1;
  while (i < lines.length && !lines[i]!.trim()) i++;
  return i + 1;
}

export type DiffLine = { t: " " | "+" | "-"; text: string };

/** A line diff by the longest common run of lines; null for texts too long to compare here. */
export function lineDiff(a: string, b: string): DiffLine[] | null {
  const x = a.split("\n"), y = b.split("\n");
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e);
  if (p.length * q.length > 4_000_000) return null;
  const n = p.length, m = q.length;
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = p[i] === q[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const mid: DiffLine[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (p[i] === q[j]) {
      mid.push({ t: " ", text: p[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) mid.push({ t: "-", text: p[i++]! });
    else mid.push({ t: "+", text: q[j++]! });
  }
  while (i < n) mid.push({ t: "-", text: p[i++]! });
  while (j < m) mid.push({ t: "+", text: q[j++]! });
  return [...x.slice(0, s).map((text): DiffLine => ({ t: " ", text })), ...mid, ...x.slice(x.length - e).map((text): DiffLine => ({ t: " ", text }))];
}

/** The diff with unchanged runs folded to two lines of context around each change. */
function Changes({ before, after }: { before: string; after: string }) {
  const diff = useMemo(() => lineDiff(before, after), [before, after]);
  if (diff === null) return <p class="muted">The document is too long to compare here. The merge request shows every change.</p>;
  if (!diff.some((d) => d.t !== " ")) return <p class="muted">Nothing changed yet.</p>;
  const near = diff.map((_, k) => diff.slice(Math.max(0, k - 2), k + 3).some((d) => d.t !== " "));
  const out: preact.JSX.Element[] = [];
  let folded = 0;
  diff.forEach((d, k) => {
    if (!near[k]) {
      folded++;
      return;
    }
    if (folded) out.push(<div key={`f${k}`} class="dl fold">{folded} unchanged line{folded === 1 ? "" : "s"}</div>);
    folded = 0;
    out.push(
      <div key={k} class={`dl ${d.t === "+" ? "add" : d.t === "-" ? "del" : ""}`}>
        <span class="dm" aria-hidden="true">{d.t}</span>
        <span class="sr">{d.t === "+" ? "Added: " : d.t === "-" ? "Removed: " : ""}</span>
        {d.text || " "}
      </div>,
    );
  });
  if (folded) out.push(<div key="f-end" class="dl fold">{folded} unchanged line{folded === 1 ? "" : "s"}</div>);
  return <div class="diff" id="doc-diff">{out}</div>;
}

type Tool = { id: string; label: string; icon: string; keys?: string; run: (ta: HTMLTextAreaElement) => void };

/** Replaces the selection, keeping the browser's own undo: insertText where it exists, setRangeText otherwise. */
function replace(ta: HTMLTextAreaElement, start: number, end: number, text: string, select?: [number, number]) {
  ta.focus();
  ta.setSelectionRange(start, end);
  const done = typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
  if (!done || ta.value.slice(start, start + text.length) !== text) {
    ta.setRangeText(text, start, end, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (select) ta.setSelectionRange(start + select[0], start + select[1]);
}

/** Wraps the selection in a mark (bold, italic, code), or takes the mark off when it is there. */
function wrap(mark: string, placeholder: string) {
  return (ta: HTMLTextAreaElement) => {
    const { selectionStart: s, selectionEnd: e, value: v } = ta;
    const sel = v.slice(s, e);
    if (v.slice(s - mark.length, s) === mark && v.slice(e, e + mark.length) === mark) return replace(ta, s - mark.length, e + mark.length, sel, [0, sel.length]);
    if (sel.startsWith(mark) && sel.endsWith(mark) && sel.length >= mark.length * 2) return replace(ta, s, e, sel.slice(mark.length, -mark.length), [0, sel.length - mark.length * 2]);
    const inner = sel || placeholder;
    replace(ta, s, e, `${mark}${inner}${mark}`, [mark.length, mark.length + inner.length]);
  };
}

/** The selected lines, whole. */
function selectedLines(ta: HTMLTextAreaElement): { start: number; end: number; lines: string[] } {
  const v = ta.value;
  const start = v.lastIndexOf("\n", ta.selectionStart - 1) + 1;
  const nl = v.indexOf("\n", Math.max(ta.selectionEnd - (ta.selectionEnd > ta.selectionStart && v[ta.selectionEnd - 1] === "\n" ? 1 : 0), ta.selectionStart));
  const end = nl < 0 ? v.length : nl;
  return { start, end, lines: v.slice(start, end).split("\n") };
}

const HEADING_MARK = /^#{1,6}\s+/;
const LIST_MARK = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/;

/** Puts a mark at the start of each selected line (a heading, a list, a quote), or takes it off when all have it. */
function prefix(kind: "h2" | "h3" | "ul" | "ol" | "task" | "quote") {
  return (ta: HTMLTextAreaElement) => {
    const { start, end, lines } = selectedLines(ta);
    const mark = (i: number) => ({ h2: "## ", h3: "### ", ul: "- ", ol: `${i + 1}. `, task: "- [ ] ", quote: "> " })[kind];
    const has = (l: string) =>
      kind === "h2" ? /^##\s/.test(l) : kind === "h3" ? /^###\s/.test(l) : kind === "ol" ? /^\s*\d+[.)]\s/.test(l) : kind === "task" ? /^\s*[-*+]\s+\[[ xX]\]\s/.test(l) : kind === "quote" ? /^>\s?/.test(l) : /^\s*[-*+]\s(?!\[[ xX]\])/.test(l);
    const content = lines.filter((l) => l.trim());
    const off = content.length > 0 && content.every(has);
    let n = 0;
    const next = lines.map((l) => {
      if (!l.trim()) return l;
      const bare = kind === "h2" || kind === "h3" ? l.replace(HEADING_MARK, "") : l.replace(LIST_MARK, "$1");
      if (off) return bare;
      const indent = /^\s*/.exec(bare)![0];
      return kind === "h2" || kind === "h3" ? `${mark(0)}${bare.trimStart()}` : `${indent}${mark(n++)}${bare.slice(indent.length)}`;
    });
    const text = next.join("\n");
    replace(ta, start, end, text, [text.length, text.length]);
  };
}

const link = (ta: HTMLTextAreaElement) => {
  const { selectionStart: s, selectionEnd: e, value: v } = ta;
  const sel = v.slice(s, e);
  if (/^https?:\/\/\S+$/.test(sel)) return replace(ta, s, e, `[link text](${sel})`, [1, 10]);
  const label = sel || "link text";
  replace(ta, s, e, `[${label}](https://)`, sel ? [label.length + 3, label.length + 11] : [1, 1 + label.length]);
};

const codeBlock = (ta: HTMLTextAreaElement) => {
  const { start, end, lines } = selectedLines(ta);
  const body = lines.join("\n");
  const lead = start > 0 && ta.value[start - 2] !== "\n" ? "\n" : "";
  replace(ta, start, end, `${lead}\`\`\`\n${body}\n\`\`\``, [lead.length + 4, lead.length + 4 + body.length]);
};

const table = (ta: HTMLTextAreaElement) => {
  const { end } = selectedLines(ta);
  const t = "\n\n| Column | Column |\n|---|---|\n| Text | Text |\n";
  replace(ta, end, end, t, [4, 10]);
};

const history = (what: "undo" | "redo") => (ta: HTMLTextAreaElement) => {
  ta.focus();
  document.execCommand(what);
};

const MOD = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl+";

const TOOLS: Tool[][] = [
  [
    { id: "h2", label: "Heading", icon: "H2", run: prefix("h2") },
    { id: "h3", label: "Subheading", icon: "H3", run: prefix("h3") },
  ],
  [
    { id: "bold", label: "Bold", icon: "B", keys: "B", run: wrap("**", "bold text") },
    { id: "italic", label: "Italic", icon: "I", keys: "I", run: wrap("_", "italic text") },
    { id: "code", label: "Code", icon: "</>", keys: "E", run: wrap("`", "code") },
    { id: "link", label: "Link", icon: "🔗", keys: "K", run: link },
  ],
  [
    { id: "ul", label: "Bulleted list", icon: "•", run: prefix("ul") },
    { id: "ol", label: "Numbered list", icon: "1.", run: prefix("ol") },
    { id: "task", label: "Checklist", icon: "☐", run: prefix("task") },
    { id: "quote", label: "Quote", icon: "❝", run: prefix("quote") },
  ],
  [
    { id: "codeblock", label: "Code block", icon: "{ }", run: codeBlock },
    { id: "table", label: "Table", icon: "▦", run: table },
  ],
  [
    { id: "undo", label: "Undo", icon: "↶", keys: "Z", run: history("undo") },
    { id: "redo", label: "Redo", icon: "↷", keys: "⇧Z", run: history("redo") },
  ],
];
const BY_KEY: Record<string, Tool> = Object.fromEntries(TOOLS.flat().filter((t) => t.keys && t.keys.length === 1 && t.id !== "undo").map((t) => [t.keys!.toLowerCase(), t]));

/** Enter in a list continues it, and on an empty item ends it; Tab and Shift+Tab indent a list item. */
function listKeys(e: KeyboardEvent, ta: HTMLTextAreaElement): boolean {
  if (ta.selectionStart !== ta.selectionEnd) return false;
  const v = ta.value;
  const at = ta.selectionStart;
  const start = v.lastIndexOf("\n", at - 1) + 1;
  const line = v.slice(start, at);
  const m = /^(\s*)([-*+]|(\d+)([.)]))(\s+\[[ xX]\])?\s+/.exec(line);
  if (!m) return false;
  if (e.key === "Tab") {
    if (e.shiftKey) {
      const cut = Math.min(2, m[1]!.length);
      if (cut) replace(ta, start, start + cut, "", [at - start - cut, at - start - cut]);
    } else replace(ta, start, start, "  ", [at - start + 2, at - start + 2]);
    return true;
  }
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return false;
  if (line.trim() === m[0].trim()) {
    replace(ta, start, at, "");
    return true;
  }
  const marker = m[3] ? `${Number(m[3]) + 1}${m[4]}` : m[2]!;
  const item = `\n${m[1]}${marker}${m[5] ? " [ ]" : ""} `;
  replace(ta, at, at, item, [item.length, item.length]);
  return true;
}

function draftKey(slug: string, path: string): string {
  return `hub-draft:${slug}:${path}`;
}
function loadDraft(slug: string, path: string, base: string): string | undefined {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(slug, path)) ?? "null") as { base?: string; text?: string } | null;
    return d?.base === base && typeof d.text === "string" ? d.text : undefined;
  } catch {
    return undefined;
  }
}
function keepDraft(slug: string, path: string, base: string, text: string | undefined) {
  try {
    if (text === undefined) localStorage.removeItem(draftKey(slug, path));
    else localStorage.setItem(draftKey(slug, path), JSON.stringify({ base, text }));
  } catch {
    // Private windows and blocked storage: the draft lives in the page only.
  }
}

export function DocumentEditor({ slug, path, scope, base, onClose }: { slug: string; path: string; scope: Exclude<EditScope, { kind: "none" }>; base: string; onClose: (save?: Save) => void }) {
  const { me, session, project, assistant, savesEnabled, savesWhy } = useApp();
  const original = useMemo(() => (scope.kind === "section" ? sectionText(base, scope.heading) : base), [base, scope]);
  const restored = useMemo(() => loadDraft(slug, path, base), [slug, path, base]);
  const [text, setText] = useState(restored ?? original);
  const [view, setView] = useState<"write" | "preview" | "changes">("write");
  const [check, setCheck] = useState<{ for: string; analysis?: EditAnalysis; offered: boolean; error?: string } | undefined>(undefined);
  const [wording, setWording] = useState(false);
  const { run, busy, problem } = useAction();
  const ta = useRef<HTMLTextAreaElement>(null);
  const dirty = text !== original;
  const as = session.demo ? me.user : undefined;

  // The hub reads the edit a moment after typing stops; an answer for an older text is dropped.
  useEffect(() => {
    if (!dirty) {
      setCheck(undefined);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void api.editCheck(as, { slug, path, base, text }).then((r) => {
        if (!live) return;
        setCheck(r.ok ? { for: text, analysis: r.analysis, offered: r.offered } : { for: text, offered: false, error: r.error });
      });
    }, 450);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text, dirty, slug, path, base, as]);

  useEffect(() => keepDraft(slug, path, base, dirty ? text : undefined), [text, dirty, slug, path, base]);

  // Leaving the page with unsaved words asks first.
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);

  const a = check?.for === text ? check.analysis : undefined;
  const checking = dirty && check?.for !== text;
  const blocks = a?.findings.filter((f) => f.level === "block") ?? [];
  const warns = a?.findings.filter((f) => f.level === "warn") ?? [];
  const firstLine = scope.kind === "section" ? sectionFirstLine(base, scope.heading) : 1;
  const meaningCmd = a?.step ? hubCmd(assistant, "run", `${a.step} ${slug}`) : undefined;

  const why = !savesEnabled
    ? (savesWhy ?? "This checkout has no remote to save to.")
    : !dirty
      ? "Nothing changed yet."
      : checking
        ? "Checking your edit…"
        : check?.error
          ? check.error
          : blocks.length
            ? "Fix what is marked first."
            : a?.wordingRequired && !wording
              ? "Say that only the wording changed, or run the step in your assistant for a change of meaning."
              : undefined;

  const jump = (line: number | undefined) => {
    const el = ta.current;
    if (!line || !el) return;
    setView("write");
    const at = line - firstLine;
    const lines = el.value.split("\n");
    if (at < 0 || at >= lines.length) return;
    const start = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start, start + lines[at]!.length);
    });
  };

  const onKey = (e: KeyboardEvent) => {
    const el = e.currentTarget as HTMLTextAreaElement;
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "s") {
        e.preventDefault();
        if (!why && !busy) void save();
        return;
      }
      const tool = BY_KEY[k];
      if (tool && !e.shiftKey) {
        e.preventDefault();
        tool.run(el);
        return;
      }
    }
    if ((e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey && !e.altKey && listKeys(e, el)) e.preventDefault();
  };

  const save = async () => {
    const ok = await run("edit", { slug, path, base, text, ...(check?.offered ? { wording } : {}) });
    if (ok) {
      keepDraft(slug, path, base, undefined);
      onClose();
    }
  };

  const cancel = () => {
    if (dirty && !window.confirm("Drop your changes to this document?")) return;
    keepDraft(slug, path, base, undefined);
    onClose();
  };

  const stepRole = (id: string) => project.flow.steps.find((s) => s.id === id)?.role ?? "";

  return (
    <div class="editor" id="doc-editor">
      <div class="row sp">
        <span class="k">{scope.kind === "section" ? `Editing the section ${scope.heading}` : "Editing"}</span>
        <div class="seg sm" role="tablist" aria-label="Editor view">
          {(["write", "preview", "changes"] as const).map((v) => (
            <button type="button" role="tab" key={v} id={`doc-view-${v}`} aria-selected={view === v} aria-pressed={view === v} onClick={() => setView(v)}>
              {v === "write" ? "Write" : v === "preview" ? "Preview" : `Changes${a && a.changed ? ` +${a.lines.added} −${a.lines.removed}` : ""}`}
            </button>
          ))}
        </div>
      </div>
      {restored !== undefined && restored !== original && <p class="reason">Your unsaved draft of this document is back.</p>}
      {view === "write" && (
        <>
          <div class="toolbar" role="toolbar" aria-label="Formatting">
            {TOOLS.map((group, g) => (
              <span class="tgroup" key={g}>
                {group.map((t) => (
                  <button type="button" key={t.id} class={`tool t-${t.id}`} data-tool={t.id} aria-label={t.label} title={t.keys ? `${t.label} (${MOD}${t.keys})` : t.label} onMouseDown={(e) => e.preventDefault()} onClick={() => ta.current && t.run(ta.current)}>
                    {t.icon}
                  </button>
                ))}
              </span>
            ))}
          </div>
          <textarea
            ref={ta}
            id="doc-text"
            class="doctext"
            aria-label={scope.kind === "section" ? `Text of ${scope.heading} in ${path}` : `Text of ${path}`}
            spellcheck
            value={text}
            onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
            onKeyDown={onKey}
          />
        </>
      )}
      {view === "preview" && <div class="docpreview">{scope.kind === "section" ? <MarkdownDoc text={`${scope.heading}\n\n${text}`} /> : <MarkdownDoc text={text} />}</div>}
      {view === "changes" && <Changes before={original} after={text} />}

      <div class="editcheck" id="edit-check" aria-live="polite">
        {!dirty ? (
          <p class="muted">Change the text and the hub checks it as you type: what would stop the save, and what the save would do.</p>
        ) : checking && !a ? (
          <p class="muted">Checking…</p>
        ) : check?.error ? (
          <div class="problem" role="alert">
            <p>{check.error}</p>
          </div>
        ) : a ? (
          <EditFindings analysis={a} blocks={blocks} warns={warns} jump={jump} />
        ) : null}
        {a && a.changed && (
          <Effects analysis={a} wording={wording && !!check?.offered} people={(u) => names(project, u)} role={(id) => roleOf(stepRole(id)).n} />
        )}
        {a && check?.offered && (
          <label class="wording" id="doc-wording">
            <input type="checkbox" checked={wording} onChange={(e) => setWording((e.currentTarget as HTMLInputElement).checked)} />
            <span>
              <b>Only the wording changed.</b> {a.ids.length ? "Each story and criterion above means what it meant before." : "Nothing built on this document has to change."}
            </span>
          </label>
        )}
        {a?.wordingRequired && meaningCmd && (
          <div class="meaning">
            <span class="muted">Changed what it means? Leave this edit and run the step in your assistant, so the documents built on it follow:</span>
            <Cmd text={meaningCmd} />
          </div>
        )}
      </div>

      <div class="row">
        <button type="button" class="btn pri" id="doc-save" disabled={!!why || busy} onClick={() => void save()}>
          Save through a merge request
        </button>
        <button type="button" class="btn" id="doc-cancel" disabled={busy} onClick={cancel}>
          Cancel
        </button>
        {(why || busy) && <span class="reason">{busy ? "Saving…" : why}</span>}
      </div>
      {problem}
      <p class="muted small">The save is a merge request in your name. It merges by itself when hub-guard passes; the document shows the new text then.</p>
    </div>
  );
}

function EditFindings({ analysis: a, blocks, warns, jump }: { analysis: EditAnalysis; blocks: EditAnalysis["findings"]; warns: EditAnalysis["findings"]; jump: (line?: number) => void }) {
  const item = (f: EditAnalysis["findings"][number], i: number) => (
    <li key={i}>
      {f.text}
      {f.line ? (
        <>
          {" "}
          <button type="button" class="linkbtn line" onClick={() => jump(f.line)}>
            line {f.line}
          </button>
        </>
      ) : null}
    </li>
  );
  return (
    <>
      {blocks.length > 0 && (
        <div class="problem" data-edit="blocked">
          <p>
            <b>Fix before saving</b>
          </p>
          <ul class="findings">{blocks.map(item)}</ul>
        </div>
      )}
      {warns.length > 0 && (
        <div class="caution" data-edit="warnings">
          <p>
            <b>Look at these</b>
          </p>
          <ul class="findings">{warns.map(item)}</ul>
        </div>
      )}
      {!blocks.length && !warns.length && a.changed && <p class="okline" data-edit="clean">The hub found nothing that stops this edit.</p>}
      {a.ids.length > 0 && (
        <div class="idchanges" id="edit-ids">
          <span class="k">New words for</span>
          {a.ids.map((x) => (
            <div class="idchange" key={x.id}>
              <b>{x.id}</b>
              <del>{x.before}</del>
              <ins>{x.after}</ins>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** What the save does beyond the document: the sign-offs it turns stale, and the documents it marks. */
function Effects({ analysis: a, wording, people, role }: { analysis: EditAnalysis; wording: boolean; people: (u: string[]) => string; role: (step: string) => string }) {
  const items: preact.JSX.Element[] = [];
  for (const s of a.stale)
    items.push(
      <li key={`s-${s.step}`} data-effect={`stale:${s.step}`}>
        {s.resign && wording ? (
          <>
            <b>{s.step}</b> stays signed off: your save signs it again with the new text.
          </>
        ) : (
          <>
            <b>{s.step}</b> was signed off by {people(s.signers)} on the text as it was. After the save it waits for a sign-off again{s.resign ? " (yours: tick Only the wording changed to sign it in the same save)" : ""}.
          </>
        )}
      </li>,
    );
  for (const m of a.marks)
    items.push(
      <li key={`m-${m.step}-${m.file}`} data-effect={`mark:${m.step}${m.team ? `:${m.team}` : ""}`}>
        {m.covered && wording && !a.earlier ? (
          <>
            <b>{m.team ? `The ${m.team} team's tasks` : m.file}</b>: no validation needed, as you say only the wording changed.
          </>
        ) : (
          <>
            <b>{m.team ? `The ${m.team} team's tasks` : m.file}</b> will show "needs validation"{m.ids.length ? ` for ${m.ids.join(", ")}` : ""}, until {m.team ? "the team's lead" : `its owner (${role(m.step)})`} runs {m.step} again or chooses No change needed.
          </>
        )}
      </li>,
    );
  return (
    <div class="effects" id="edit-effects">
      <span class="k">What the save does</span>
      {items.length ? <ul class="choices">{items}</ul> : <p class="muted">Nothing else changes: no sign-off approves this text yet, and no finished document is built on it.</p>}
      {a.earlier && <p class="muted">Earlier changes of the spec still wait for validation, so this save marks nothing as checked: the owners see your change with the earlier ones.</p>}
    </div>
  );
}
