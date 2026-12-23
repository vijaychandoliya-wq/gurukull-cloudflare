import React, { createContext, useContext, useMemo, useState, useCallback, useEffect, useRef } from 'react';
import {useLanguage} from '../i18n/LanguageProvider';
import { apiClient, API, TOKEN_KEY, SCHOOL_CODE_KEY, clearPortalSession } from '../services/api';
import { applyFavicon } from '../utils/schoolLogo';

export type RoleType =
  | 'superadmin'
  | 'sitesubadmin'
  | 'schooladmin'
  | 'schoolsubadmin'
  | 'principal'
  | 'teacher'
  | 'student'
  | 'parent'
  | 'librarian'
  | 'alumni'
  | 'receptionist'
  | 'accountant'
  | 'stockkeeper'
  | 'nonteaching'
  | 'staff';

export interface UserProfile {
  id: string | number;
  name: string;
  email: string | null;
  mobile: string | null;
  avatar?: string;
  usergroupId: number | null;
  designation: string | null;
  roles: RoleType[];
}

interface AuthContextType {
  user: UserProfile | null;
  schoolCode: string | null;
  schoolName: string | null;
  academicYear: string | null;
  schoolLogo: string | null;
  refreshSchool: () => Promise<void>;
  isAuthenticated: boolean;
  login: (schoolCode: string, identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasRole: (...roles: RoleType[]) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const USER_KEY = 'gurukul_user';
type SchoolIdentity = { name: string | null; academicYear: string | null; logo: string | null };
const EMPTY_SCHOOL: SchoolIdentity = { name: null, academicYear: null, logo: null };

function mergeSchoolIdentity(current: SchoolIdentity, raw: Record<string, any>): SchoolIdentity {
  return {
    name: raw.name !== undefined ? (raw.name ?? null) : current.name,
    academicYear: raw.academicYear !== undefined ? (raw.academicYear ?? null) : current.academicYear,
    logo: 'logo' in raw ? (raw.logo ?? null) : current.logo,
  };
}

function readSchoolPayload(response: any): Record<string, any> | null {
  const payload = response?.data?.data;
  const candidate = payload?.school ?? payload;
  return candidate && typeof candidate === 'object' ? candidate : null;
}

function readStoredUser(): UserProfile | null {
  try {
    if (!localStorage.getItem(TOKEN_KEY) || !localStorage.getItem(SCHOOL_CODE_KEY)) {
      clearPortalSession();
      return null;
    }
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  } catch {
    return null;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Session is restored from the last successful login only. The previous
  // implementation seeded a hardcoded "Dr. Rajesh Sharma" principal, so the
  // app always rendered as an authenticated admin and no login was possible.
  const [user, setUser] = useState<UserProfile | null>(readStoredUser);
  const [schoolCode, setSchoolCode] = useState<string | null>(
    () => localStorage.getItem(SCHOOL_CODE_KEY)
  );
  const [school, setSchool] = useState<SchoolIdentity>(
    () => {
      try {
        return JSON.parse(localStorage.getItem('gurukul_school') || 'null') ?? EMPTY_SCHOOL;
      } catch {
        return EMPTY_SCHOOL;
      }
    }
  );
  const sessionGeneration = useRef(0);

  const persistSchool = useCallback((updater: (current: SchoolIdentity) => SchoolIdentity) => {
    setSchool((current) => {
      const next = updater(current);
      localStorage.setItem('gurukul_school', JSON.stringify(next));
      applyFavicon(next.logo);
      return next;
    });
  }, []);

  const fetchSchoolIdentity = useCallback(async (preferOptions: boolean) => {
    if (preferOptions) {
      try {
        const opts = await apiClient.get(API.idCardOptionsApi);
        const s = readSchoolPayload(opts);
        if (s) return s;
      } catch {
        // Non-admin accounts or setup sessions fall through to school details.
      }
    }
    const details = await apiClient.get(API.schoolDetails);
    return readSchoolPayload(details);
  }, []);

  const {restoreAccountLocale}=useLanguage();
  useEffect(() => {
    if (!user) return;
    applyFavicon(school.logo);
  }, [user, school.logo]);

  useEffect(()=>{
    if(!user?.id||!schoolCode)return;
    let active=true;
    const generation=sessionGeneration.current;
    apiClient.get(API.localePreferenceApi).then(response=>{
      if(active&&generation===sessionGeneration.current&&response.data?.data?.localeTag)restoreAccountLocale(response.data.data.localeTag);
    }).catch(()=>{/* Optional preference lookup must not prevent sign-in. */});
    apiClient.get(API.schoolDetails).then(response=>{
      const s=readSchoolPayload(response);
      if(active&&generation===sessionGeneration.current&&s)persistSchool(current=>mergeSchoolIdentity(current,s));
    }).catch(()=>{/* Optional school branding lookup must not prevent sign-in. */});
    return ()=>{active=false;};
  },[user?.id,schoolCode,restoreAccountLocale,persistSchool]);

  const login = useCallback(
    async (code: string, identifier: string, password: string) => {
      const normalisedCode = code.trim().toUpperCase();

      // A new sign-in cannot inherit the previous actor's profile or school branding.
      sessionGeneration.current += 1;
      const generation = sessionGeneration.current;
      clearPortalSession();
      applyFavicon(null);
      setUser(null);
      setSchoolCode(null);
      setSchool(EMPTY_SCHOOL);

      // Set before the call so the request interceptor can resolve the tenant.
      localStorage.setItem(SCHOOL_CODE_KEY, normalisedCode);

      try {
        const response = await apiClient.post(API.portalLogin, {
          email: identifier.trim(),
          password,
        });

        const { token, user: profile } = response.data;
        if (typeof token !== 'string' || !token || !profile?.id || !Array.isArray(profile.roles)) {
          throw new Error('Login returned an invalid session.');
        }
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(USER_KEY, JSON.stringify(profile));

        setSchoolCode(normalisedCode);
        setUser(profile);
        if (response.data.school) {
          const identity: SchoolIdentity = {
            name: response.data.school.name ?? null,
            academicYear: null,
            logo: response.data.school.logo ?? null,
          };
          setSchool(identity);
          localStorage.setItem('gurukul_school', JSON.stringify(identity));
          applyFavicon(identity.logo);
        }

        // School identity for the sidebar header and favicon. Best-effort: a failure here
        // must not block a successful sign-in.
        try {
          const s = await fetchSchoolIdentity(true);
          if (generation === sessionGeneration.current && s) {
            persistSchool((current) => mergeSchoolIdentity(current, s));
          }
        } catch {
          // Sidebar falls back to the generic product name.
        }
      } catch (error) {
        clearPortalSession();
        applyFavicon(null);
        setUser(null);
        throw error;
      }
    },
    [fetchSchoolIdentity, persistSchool]
  );

  const logout = useCallback(async () => {
    sessionGeneration.current += 1;
    try {
      await apiClient.post(API.logout);
    } catch {
      // Server-side revocation is best-effort; clear locally regardless.
    }
    clearPortalSession();
    applyFavicon(null);
    setUser(null);
    setSchoolCode(null);
    setSchool(EMPTY_SCHOOL);
  }, []);

  /** Re-reads school identity so a logo change shows without signing out. */
  const refreshSchool = useCallback(async () => {
    const generation = sessionGeneration.current;
    try {
      const s = await fetchSchoolIdentity(true);
      if (generation === sessionGeneration.current && s) {
        persistSchool((current) => mergeSchoolIdentity(current, s));
      }
    } catch {
      // Leave the cached values in place.
    }
  }, [fetchSchoolIdentity, persistSchool]);

  const hasRole = useCallback(
    (...roles: RoleType[]) => !!user && roles.some((r) => user.roles?.includes(r)),
    [user]
  );

  const value = useMemo<AuthContextType>(
    () => ({
      user,
      schoolCode,
      schoolName: school.name,
      academicYear: school.academicYear,
      schoolLogo: school.logo,
      refreshSchool,
      isAuthenticated: !!user && !!localStorage.getItem(TOKEN_KEY),
      login,
      logout,
      hasRole,
    }),
    [user, schoolCode, school, login, logout, hasRole, refreshSchool]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
