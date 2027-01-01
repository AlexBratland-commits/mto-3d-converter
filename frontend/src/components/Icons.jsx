const Icon = ({ children }) => (
  <svg className="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const IconDrawing = () => <Icon><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M5.5 12.5 9 10.5V7l5 3M12.5 3.5v13" /></Icon>;
export const IconMTO = () => <Icon><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" /><path d="M2.5 8h15M2.5 12.2h15M7.5 8v8.5" /></Icon>;
export const IconUnits = () => <Icon><path d="M10 2.5 16.5 6v8L10 17.5 3.5 14V6z" /><path d="M3.5 6 10 9.6 16.5 6M10 9.6v7.9" /></Icon>;
export const IconModel = () => <Icon><path d="M3 14.5 9 11V5l8 4.5" /><circle cx="9" cy="11" r="1.8" /><circle cx="3" cy="14.5" r="1" /><circle cx="17" cy="9.5" r="1" /></Icon>;
export const IconPCF = () => <Icon><path d="M11.5 2.5H5.5A1.5 1.5 0 0 0 4 4v12a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 16V7z" /><path d="M11.5 2.5V7H16M7.5 11h5M7.5 14h3" /></Icon>;
export const IconDiff = () => <Icon><path d="M6.5 3.5v13M13.5 3.5v13M3 7l3.5-3.5L10 7M10 13l3.5 3.5L17 13" /></Icon>;
export const IconWords = () => <Icon><path d="M10 5.5C8.5 4.2 6 3.8 3 4v11.5c3-.2 5.5.2 7 1.5 1.5-1.3 4-1.7 7-1.5V4c-3-.2-5.5.2-7 1.5zM10 5.5V17" /></Icon>;
export const IconKey = () => <Icon><circle cx="6.5" cy="13.5" r="3.5" /><path d="m9 11 7.5-7.5M13.5 6.5 16 9" /></Icon>;
