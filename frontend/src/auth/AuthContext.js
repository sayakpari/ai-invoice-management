import { createContext } from 'react';

/** Holds the signed-in state; provided by <AuthProvider>, read with useAuth(). */
export const AuthContext = createContext(null);
