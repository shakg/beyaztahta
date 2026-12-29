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

const upright = matchMedia("(max-width: 600px) and (max-aspect-ratio: 1/1)");

/** True on phones held upright, where the whole board would be too small to read. */
export function useUpright(): boolean {
  return useSyncExternalStore(
    (cb) => {
      upright.addEventListener("change", cb);
      return () => upright.removeEventListener("change", cb);
    },
    () => upright.matches,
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
