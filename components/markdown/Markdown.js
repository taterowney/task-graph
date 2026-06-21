"use client";

/**
 * Render a markdown string as React using Markdoc.
 *
 * Kept tiny and dependency-light; styling lives in `.md-content` (globals.css).
 * This is the read/preview surface for node descriptions. (A richer CodeMirror
 * editing surface is planned for a later polish phase.)
 */

import Markdoc from "@markdoc/markdoc";
import React, { useMemo } from "react";

export function Markdown({ source }) {
  const rendered = useMemo(() => {
    if (!source || !source.trim()) return null;
    const ast = Markdoc.parse(source);
    const content = Markdoc.transform(ast);
    return Markdoc.renderers.react(content, React);
  }, [source]);

  if (!rendered) return null;
  return <div className="md-content text-sm text-gray-700">{rendered}</div>;
}
