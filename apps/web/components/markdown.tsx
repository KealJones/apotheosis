import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

/** react-markdown hands every renderer its AST `node`; it must not reach the DOM as an attribute. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const dom = <P extends { node?: unknown }>({ node, ...rest }: P) => rest;

const components: Components = {
  p: (props) => <p className="leading-relaxed" {...dom(props)} />,
  a: (props) => (
    <a
      target="_blank"
      rel="noreferrer"
      className="text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground"
      {...dom(props)}
    />
  ),
  ul: (props) => <ul className="list-disc space-y-1 pl-5 marker:text-muted-foreground" {...dom(props)} />,
  ol: (props) => <ol className="list-decimal space-y-1 pl-5 marker:text-muted-foreground" {...dom(props)} />,
  h1: (props) => <h3 className="text-base font-semibold" {...dom(props)} />,
  h2: (props) => <h3 className="text-sm font-semibold" {...dom(props)} />,
  h3: (props) => <h4 className="text-sm font-semibold" {...dom(props)} />,
  h4: (props) => <h4 className="text-sm font-medium" {...dom(props)} />,
  blockquote: (props) => (
    <blockquote className="border-l-2 border-border pl-3 text-muted-foreground" {...dom(props)} />
  ),
  code: ({ className, ...props }) => (
    <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]", className)} {...dom(props)} />
  ),
  pre: (props) => (
    <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs [&_code]:bg-transparent [&_code]:p-0" {...dom(props)} />
  ),
  table: (props) => (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs" {...dom(props)} />
    </div>
  ),
  th: (props) => <th className="border-b border-border px-2 py-1 font-medium" {...dom(props)} />,
  td: (props) => <td className="border-b border-border/60 px-2 py-1 align-top" {...dom(props)} />,
  hr: () => <hr className="border-border" />,
};

/**
 * Renders model and captured text (chat replies, standups, summaries) as GitHub-flavored
 * markdown. Raw HTML in the text is not rendered (react-markdown's default), so captured
 * content can't inject markup.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("space-y-2 text-sm break-words", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
