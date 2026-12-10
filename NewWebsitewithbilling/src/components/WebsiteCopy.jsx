import { createContext, useContext } from 'react';
export const WebsiteCopy = createContext({});
export function useCopy(section) {
  return useContext(WebsiteCopy)?.[section] || {};
}
