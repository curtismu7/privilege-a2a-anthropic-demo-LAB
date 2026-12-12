import { useEffect, useRef } from "react";

// Move the existing imperative tab controls into the shared two-column composition. The original
// DOM nodes, ids, listeners and server controller stay in use; React owns only this mounting point.
export default function TabControls({ ids, className = "" }) {
  const host = useRef(null);
  useEffect(() => {
    const nodes = ids.map((id) => document.getElementById(id)).filter(Boolean);
    const homes = nodes.map((node) => ({ node, parent: node.parentNode, next: node.nextSibling }));
    if (host.current) nodes.forEach((node) => host.current.appendChild(node));
    return () => {
      for (const { node, parent, next } of homes) {
        if (parent) parent.insertBefore(node, next?.parentNode === parent ? next : null);
      }
    };
  }, [ids.join("\0")]); // ids are fixed server-owned DOM ids
  return <details className="tab-settings" data-testid="tab-settings"><summary>Settings</summary><div ref={host} className={`tab-controls ${className}`} data-testid="tab-controls" /></details>;
}
