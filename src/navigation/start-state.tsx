import { createContext, use, useState } from 'react';

/** The sheets that can start open. */
export type SheetName = 'account' | 'add-feed' | 'new-address';

/**
 * Where a screen starts (FEE-105): a sheet open, a chip being edited, or the list a few rows down. The state gallery's
 * worlds set it, as they provide their Feeds; the app always starts with nothing open, at the top. Screens read it
 * here, so none of them takes a prop only the gallery uses.
 */
export type StartState = {
  sheet?: SheetName;
  /** The chip that starts being edited, by its Feed's id, or already being named (D79). */
  chipEdit?: { id: string; naming?: true };
  /** Add a Feed's menu of a site's feeds starts open (FEED-210). */
  siteMenu?: boolean;
  /** The row the list starts at. */
  startAtRow?: number;
  /** The dialog that starts open, over its sheet: choosing the Theme (FEED-191). */
  dialog?: 'theme';
};

export const StartContext = createContext<StartState>({});

/** Where this screen starts. */
export function useStartState(): StartState {
  return use(StartContext);
}

/** A sheet's open state, held by whatever opens it: shut, unless the world starts it open. */
export function useSheet(name: SheetName) {
  const { sheet } = useStartState();
  return useState(sheet === name);
}
