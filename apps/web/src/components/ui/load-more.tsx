import { useEffect, useRef } from "react";

/**
 * The end of a list that has more. It asks for the next page when it comes into view, and again
 * when a page lands (`rows` grows, or `loading` ends) while it is still in view; `children` are
 * the rows shown while one loads. After a failed page it waits until it has left the view and
 * come back.
 */
function LoadMore({
  rows,
  onLoadMore,
  loading,
  failed = false,
  label,
  className,
  children,
}: {
  /** How many rows the list shows now. */
  rows: number;
  onLoadMore: () => void;
  loading: boolean;
  failed?: boolean;
  label: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;
  useEffect(() => {
    const element = ref.current;
    if (!element || loading) return;
    let armed = !failed;
    const observer = new IntersectionObserver((records) => {
      const inView = records.some((record) => record.isIntersecting);
      if (inView && armed) onLoadMoreRef.current();
      if (!inView) armed = true;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [rows, loading, failed]);
  return (
    <div
      ref={ref}
      role="status"
      aria-busy={loading}
      aria-label={label}
      data-slot="load-more"
      className={className}
    >
      {children}
    </div>
  );
}

export { LoadMore };
