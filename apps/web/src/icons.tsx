import type { ReactNode } from "react";

const Icon = (p: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    {p.children}
  </svg>
);

export const WriteIcon = () => (
  <Icon>
    <path d="M4 20l1-4.5L16.5 4 20 7.5 8.500 19zM14 6.500 17.500 10" />
  </Icon>
);
export const AddIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);
export const EraseIcon = () => (
  <Icon>
    <path d="M9 19 4 14l9.500-9.500 6 6L11 19zM8.500 9.500l6 6M9 19h11" />
  </Icon>
);
export const TitleIcon = () => (
  <Icon>
    <path d="M7 5h10M12 5v10M5 20h14" />
  </Icon>
);
/** A tiny board showing exactly the line that will be drawn. */
export const LineIcon = (p: { dir: "v" | "h" }) => (
  <Icon>
    <rect x="3" y="5" width="18" height="14" rx="1" opacity=".5" />
    <path d={p.dir === "v" ? "M12 5v14" : "M3 12h18"} strokeWidth="2.6" />
  </Icon>
);
export const GearIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="3" />
    <path d="M10.300 3h3.400l.5 2.600 1.700 1 2.500-.9 1.700 2.900-2 1.750v2l2 1.750-1.700 2.900-2.500-.9-1.700 1-.5 2.600h-3.400l-.5-2.600-1.700-1-2.500.9-1.700-2.900 2-1.750v-2l-2-1.750 1.700-2.900 2.500.9 1.700-1z" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);
