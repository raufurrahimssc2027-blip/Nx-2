import React, { useState, useEffect } from 'react';
import { auth, db } from './lib/firebase';
import { onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { AdminSecurityGate } from './views/admin/AdminSecurityGate';
import { Shield, Lock, LogOut, Loader2, Sparkles } from 'lucide-react';

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [adminRole, setAdminRole] = useState<'admin' | 'super_admin' | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        try {
          const email = (fbUser.email || '').toLowerCase().trim();
          const SOLE_SUPER_ADMIN_EMAIL = 'raufurrahimssc2027@gmail.com';
          if (email === SOLE_SUPER_ADMIN_EMAIL) {
            setIsAdmin(true);
            setAdminRole('super_admin');
          } else {
            const adminDocRef = doc(db, 'admins', fbUser.uid);
            const adminSnap = await getDoc(adminDocRef);
            const adminData = adminSnap.data();
            if (
              adminSnap.exists() &&
              adminData?.active === true &&
              adminData?.role === 'admin' &&
              adminData?.grantedBy === SOLE_SUPER_ADMIN_EMAIL
            ) {
              setIsAdmin(true);
              setAdminRole('admin');
            } else {
              setIsAdmin(false);
              setAdminRole(null);
            }
          }
        } catch (e) {
          console.error('Error verifying admin status:', e);
          setIsAdmin(false);
        }
      } else {
        setIsAdmin(false);
        setAdminRole(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = async () => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (error: any) {
      console.error('Google login error:', error);
      alert('Login failed: ' + error.message);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full glass-panel p-8 rounded-3xl border border-slate-800 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-blue-600/20 border border-blue-500/30 text-blue-400 flex items-center justify-center mx-auto shadow-lg">
            <Shield className="w-8 h-8" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">Nexora Admin Portal</h1>
            <p className="text-sm text-slate-400 mt-1">Secure Management & Control Center</p>
          </div>
          <button
            onClick={handleGoogleLogin}
            className="w-full py-3.5 px-4 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition-all shadow-md shadow-blue-600/25 flex items-center justify-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Sign in with Google Admin Account</span>
          </button>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full glass-panel p-8 rounded-3xl border border-slate-800 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-red-600/20 border border-red-500/30 text-red-400 flex items-center justify-center mx-auto shadow-lg">
            <Lock className="w-8 h-8" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Access Denied</h1>
            <p className="text-sm text-slate-400 mt-1">
              Account <span className="text-slate-200 font-medium">{user.email}</span> does not have administrator privileges.
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="w-full py-3 px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-sm transition-all flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    );
  }

  return <AdminSecurityGate />;
}
