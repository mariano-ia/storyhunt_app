'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import {
    browserLocalPersistence, getAuth, indexedDBLocalPersistence, initializeAuth,
    onAuthStateChanged, signInWithEmailAndPassword, signOut, User, Auth,
} from 'firebase/auth';
import app from './firebase';

// Only email + password is used. Leaving out the popup/redirect sign-in support
// keeps Firebase from loading Google scripts into every page.
function createAuth(): Auth {
    try {
        return initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
    } catch {
        return getAuth(app); // already initialized (hot reload)
    }
}

const auth: Auth = createAuth();

interface AuthContextType {
    user: User | null;
    loading: boolean;
    signIn: (email: string, password: string) => Promise<void>;
    logOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
    user: null,
    loading: true,
    signIn: async () => { },
    logOut: async () => { },
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const unsub = onAuthStateChanged(auth, (u) => {
            setUser(u);
            setLoading(false);
        });
        return unsub;
    }, []);

    const signIn = async (email: string, password: string) => {
        await signInWithEmailAndPassword(auth, email, password);
    };

    const logOut = async () => {
        await signOut(auth);
    };

    return (
        <AuthContext.Provider value={{ user, loading, signIn, logOut }}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => useContext(AuthContext);
export { auth };
