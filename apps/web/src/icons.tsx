import type { ReactNode } from "react";

const Icon = (p: { children: ReactNode }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    {p.children}
  </svg>
);

export const EraseIcon = () => (
  <Icon>
    <path d="M9 19 4 14l9.500-9.500 6 6L11 19zM8.500 9.500l6 6M9 19h11" />
  </Icon>
);
export const DeleteIcon = () => (
  <Icon>
    <path d="M4 7h16M9.500 7V4h5v3M6.500 7l1 13h9l1-13M10.500 11v5M13.500 11v5" />
  </Icon>
);
export const GripIcon = () => (
  <Icon>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" strokeWidth="2.8" />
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
export const MoreIcon = () => (
  <Icon>
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
  </Icon>
);
