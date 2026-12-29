import { useEffect, useState, useSyncExternalStore } from "react";

const query = matchMedia("(hover: none), (pointer: coarse), (max-width: 700px)");

/** True on phones and tablets, where controls sit beside the board, not on it. */
export function useCompact(): boolean {
  return useSyncExternalStore(
    (cb) => {
      query.addEventListener("change", cb);
      return () => query.removeEventListener("change", cb);
    },
    () => query.matches,
  );
}

/** The part of the screen left above the on-screen keyboard. */
export function useVisibleArea() {
  const view = window.visualViewport;
  const read = () => ({ height: view?.height ?? innerHeight, top: view?.offsetTop ?? 0 });
  const [area, setArea] = useState(read);
  useEffect(() => {
    const update = () => setArea(read());
    view?.addEventListener("resize", update);
    view?.addEventListener("scroll", update);
    return () => {
      view?.removeEventListener("resize", update);
      view?.removeEventListener("scroll", update);
    };
  }, []);
  return area;
}
