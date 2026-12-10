// define_term's answers: the glossary in CONTEXT.md, read at build time, so the Ask box
// and the project's own glossary can't disagree.

import contextMarkdown from "../../../CONTEXT.md?raw";

/**
 * CONTEXT.md writes each term as
 *   **Denial Rate**:
 *   Denials divided by Decided Applications, within one Activity Year.
 * Returns {term: first line of its definition}.
 */
export const parseGlossary = (markdown: string): Map<string, string> => {
  const terms = new Map<string, string>();
  for (const match of markdown.matchAll(/^\*\*(.+?)\*\*:\r?\n(.+)$/gm)) {
    terms.set(match[1], match[2].trim());
  }
  return terms;
};

export const glossary = parseGlossary(contextMarkdown);
