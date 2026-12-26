"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const buffer = 400; // pixels rendered above and below the visible area

/** Keep native page scrolling for short lists. Render only nearby rows over 50. */
export default function VirtualRows({ rows, children, estimate = 80 }) {
  if (rows.length <= 50) return rows.map(children);
  return <WindowedRows rows={rows} estimate={estimate}>{children}</WindowedRows>;
}

function WindowedRows({ rows, estimate, children }) {
  const viewport = useRef(null);
  const [view, setView] = useState({ top: 0, height: 700 });
  // Rows differ in height, so replace each estimate once the row has been rendered.
  const [heights, setHeights] = useState({});

  const onResize = useCallback((id, height) => {
    setHeights(known => known[id] === height ? known : { ...known, [id]: height });
  }, []);

  useEffect(() => {
    const element = viewport.current;
    const update = () => setView({ top: element.scrollTop, height: element.clientHeight });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, []);

  let before = 0;
  let after = 0;
  const visible = [];
  let position = 0;
  for (const row of rows) {
    const height = heights[row.id] ?? estimate;
    if (position + height < view.top - buffer) before += height;
    else if (position > view.top + view.height + buffer) after += height;
    else visible.push(row);
    position += height;
  }

  return (
    <div ref={viewport} tabIndex={0} className="max-h-[68vh] overflow-auto">
      <div style={{ paddingTop: before, paddingBottom: after }}>
        {visible.map(row => <Row key={row.id} id={row.id} onResize={onResize}>{children(row)}</Row>)}
      </div>
    </div>
  );
}

function Row({ id, onResize, children }) {
  const element = useRef(null);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (element.current) onResize(id, element.current.offsetHeight);
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [id, onResize]);
  return <div ref={element}>{children}</div>;
}
