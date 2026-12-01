import { create } from 'zustand';

export interface LayoutState {
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  videoExpanded: boolean;
  setVideoExpanded: (expanded: boolean) => void;
}

export const useLayoutStore = create<LayoutState>((set) => ({
  sidebarOpen: false,
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  videoExpanded: true,
  setVideoExpanded: (expanded) => set({ videoExpanded: expanded }),
}));
