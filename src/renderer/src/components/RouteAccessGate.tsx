import { useEffect, useRef, type PropsWithChildren } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { ROLE_HOME, canAccess, isModuleEnabled, type AppRoute } from '@/app/access';
import { showAppToast } from '@/components/AppToast';
import { useAuth } from '@/features/auth/AuthContext';
import { useLicenseModules } from '@/features/auth/LicenseModulesContext';

interface RouteAccessGateProps {
  route: AppRoute;
}

export function RouteAccessGate({
  route,
  children,
}: PropsWithChildren<RouteAccessGateProps>): React.JSX.Element {
  const { user } = useAuth();
  const modules = useLicenseModules();
  const enabled = isModuleEnabled(modules, route, user?.role);

  // The POS can be closed by the licence in the middle of a bill: say where the bill went.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (route !== '/pharmacy/pos' || !user) return;
    if (enabled) wasOpen.current = true;
    else if (wasOpen.current) {
      wasOpen.current = false;
      showAppToast({
        type: 'error',
        message: 'Pharmacy was turned off for this clinic. An unfinished bill stays on this PC and comes back when it is turned on.',
      });
    }
  }, [enabled, route, user]);

  if (!user) return <Navigate to="/login" replace />;
  if (!canAccess(user.role, route)) return <Navigate to={ROLE_HOME[user.role]} replace />;
  if (!enabled) return <Navigate to={ROLE_HOME[user.role]} replace />;

  return children ? <>{children}</> : <Outlet />;
}
