import { type RefObject, useCallback, useState } from "react";

/**
 * Width of an element that may come and go. Returns the ref for the element, which also fills `element`. The virtual
 * lists know their size as well, but do not render again when only the width changes.
 */
export function useWidth<E extends HTMLElement>(element: RefObject<E | null>) {
  const [width, setWidth] = useState(0);
  const attach = useCallback(
    (node: E | null) => {
      element.current = node;
      if (!node) return;
      const measure = () => setWidth(node.clientWidth);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => {
        observer.disconnect();
        element.current = null;
      };
    },
    [element],
  );
  return [attach, width] as const;
}
