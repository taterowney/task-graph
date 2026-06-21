"use client";

/**
 * Rich markdown editor for node descriptions, built on CodeMirror via
 * @uiw/react-codemirror with the project's rich-markdoc extension (inline
 * rendering of blockquotes/tables/markdoc tags + syntax highlighting).
 *
 * CodeMirror touches the DOM at render, so this must run client-only. It is
 * loaded through `next/dynamic({ ssr: false })` by consumers (see NodeDetails),
 * which keeps it out of the static prerender.
 */

import CodeMirror, { EditorView } from "@uiw/react-codemirror";

import richMarkdoc from "@/lib/codemirror-rich-markdoc";

// Built once: the rich-markdoc plugin + soft line wrapping.
const extensions = [richMarkdoc({ markdoc: {} }), EditorView.lineWrapping];

export function MarkdownEditor({ value, onChange, placeholder }) {
  return (
    <div className="overflow-hidden rounded border border-gray-300 bg-white text-sm">
      <CodeMirror
        value={value || ""}
        extensions={extensions}
        onChange={onChange}
        placeholder={placeholder}
        theme="light"
        basicSetup={{
          lineNumbers: false,
          foldGutter: false,
          highlightActiveLine: false,
          highlightActiveLineGutter: false,
        }}
      />
    </div>
  );
}
