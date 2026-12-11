const p = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const SparkIcon = () => (<svg {...p}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z" /><path d="M19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7L19 16z" /></svg>);
export const SendIcon = () => (<svg {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>);
export const StethoscopeIcon = () => (<svg {...p}><path d="M6 3v6a4 4 0 008 0V3" /><path d="M10 13v2a5 5 0 0010 0v-1" /><circle cx="20" cy="12" r="2" /></svg>);
export const FlowerIcon = () => (<svg {...p}><circle cx="12" cy="12" r="2.5" /><path d="M12 9.5C12 6 13 4 12 3c-1 1-0 3-0 6.5M14.5 12c3.5 0 5.5 1 6.5 0-1-1-3-0-6.5 0M12 14.5c0 3.5-1 5.5 0 6.5 1-1 0-3 0-6.5M9.5 12C6 12 4 11 3 12c1 1 3 0 6.5 0" /></svg>);
export const CheckIcon = () => (<svg {...p} strokeWidth={2.4}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>);
export const SunIcon = () => (<svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>);
export const MoonIcon = () => (<svg {...p}><path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z" /></svg>);
export const PlusIcon = () => (<svg {...p}><path d="M12 5v14M5 12h14" /></svg>);
