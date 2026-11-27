import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import './reader-ai.css';

function markdownMath(value) {
  return value.replace(/(`{3,}[\s\S]*?`{3,}|~{3,}[\s\S]*?~{3,}|`+[^`]*`+)|\\\[([\s\S]*?)\\\]|\\\(([^\n]*?)\\\)/g, (match, code, display, inline) => code || (display !== undefined ? `\n\n$$\n${display}\n$$\n\n` : `$${inline}$`));
}
const markdownComponents = {
  a: ({href, children}) => href && /^(https?:|mailto:)/i.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
  img: ({alt}) => <span className="reader-ai__image-label">{alt || '图片'}</span>,
  table: ({children}) => <div className="reader-ai__table"><table>{children}</table></div>,
};

export default function ChatMarkdown({children}) {
  return <div className="reader-ai__markdown"><ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, {trust: false, throwOnError: false, maxExpand: 1000, maxSize: 20}]]} components={markdownComponents}>{markdownMath(typeof children === 'string' ? children : '')}</ReactMarkdown></div>;
}
