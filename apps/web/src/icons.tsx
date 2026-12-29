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
export const TextIcon = () => (
  <Icon>
    <path d="M3 18 8 6l5 12M4.700 14h6.600M15 18l3-7 3 7M16 15.700h4" />
  </Icon>
);
/** Lines of writing, pushed to one side of a page. */
export const AlignIcon = (p: { to: "left" | "center" | "right" }) => {
  const x = { left: 4, center: 7, right: 10 }[p.to];
  return (
    <Icon>
      <path d={`M4 6h16M${x} 10h10M4 14h16M${x} 18h10`} />
    </Icon>
  );
};
export const VAlignIcon = (p: { to: "top" | "middle" | "bottom" }) => {
  const y = { top: 7, middle: 10, bottom: 13 }[p.to];
  return (
    <Icon>
      <rect x="4" y="3" width="16" height="18" rx="1.500" opacity=".5" />
      <path d={`M7.500 ${y}h9M7.500 ${y + 4}h6`} />
    </Icon>
  );
};
/** A tiny board showing exactly the line that will be drawn. */
export const LineIcon = (p: { dir: "v" | "h" }) => (
  <Icon>
    <rect x="3" y="5" width="18" height="14" rx="1" opacity=".5" />
    <path d={p.dir === "v" ? "M12 5v14" : "M3 12h18"} strokeWidth="2.6" />
  </Icon>
);
export const MinusIcon = () => (
  <Icon>
    <path d="M5 12h14" strokeWidth="2.4" />
  </Icon>
);
export const PlusIcon = () => (
  <Icon>
    <path d="M5 12h14M12 5v14" strokeWidth="2.4" />
  </Icon>
);
export const StickerIcon = () => (
  <Icon>
    <path d="M4 4h16v10l-6 6H4zM20 14h-6v6" />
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
export const PeopleIcon = () => (
  <Icon>
    <circle cx="9" cy="8" r="3.500" />
    <path d="M2.500 20c0-4 2.500-6 6.500-6s6.500 2 6.500 6M15.500 4.800a3.500 3.500 0 0 1 0 6.400M18 14.500c2.300.8 3.500 2.700 3.500 5.500" />
  </Icon>
);
export const PencilIcon = () => (
  <Icon>
    <path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500" />
  </Icon>
);
export const HistoryIcon = () => (
  <Icon>
    <path d="M4 4v5h5M4.500 9A8.500 8.500 0 1 1 3.500 13M12 8v4.500l3 2" />
  </Icon>
);
export const ExportIcon = () => (
  <Icon>
    <path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M4 20h16" />
  </Icon>
);
export const BoardsIcon = () => (
  <Icon>
    <rect x="3" y="8" width="14" height="11" rx="1" />
    <path d="M7 5h14v10" />
  </Icon>
);
export const TemplateIcon = () => (
  <Icon>
    <rect x="3" y="4.500" width="18" height="15" rx="1.500" />
    <path d="M9.500 4.500v15M9.500 12H21" />
  </Icon>
);
export const PersonIcon = () => (
  <Icon>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.500 20.500c0-4 3-6 7.500-6s7.500 2 7.500 6" />
  </Icon>
);
/** Points right. Turned around, it goes back. */
export const ChevronIcon = () => (
  <Icon>
    <path d="M9.500 5.500 16 12l-6.500 6.500" />
  </Icon>
);
