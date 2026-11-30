import type { PropsWithChildren } from 'react';
import React, { useMemo, useState, useEffect } from 'react';
import { MutationCache, QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ColorModeContext, type ColorMode } from './colorMode';
import { ThemeRegistry } from '@/theme';
import { AuthProvider } from '@/features/auth/AuthContext';
import { LicenseModulesProvider } from '@/features/auth/LicenseModulesContext';
import { useSocket, useRealtimeInvalidation } from '@/hooks';
import { AppointmentToast } from '@/components/AppointmentToast';
import { AppToastHost, showAppToast } from '@/components/AppToast';
import { UpdateBanner } from '@/components/UpdateBanner';
import { UpdateProvider } from '@/context/updateProvider';
import { DatabaseModeProvider } from '@/context/DatabaseModeProvider';
import { SyncProvider } from '@/context/SyncContext';
import { httpBatchLink } from '@trpc/client';
import { trpc } from '@/utils/trpc';

function RealtimeBootstrap({ children }: PropsWithChildren): React.JSX.Element {
  useSocket();
  useRealtimeInvalidation();
  const queryClient = useQueryClient();

  useEffect(() => {
    const offLan = window.clinic.settings?.onLanReconnected?.(() => {
      window.location.reload();
    });
    const offResume = window.clinic.settings?.onSystemResumed?.(() => {
      console.log('[CareFlow] System resumed from sleep — refreshing queries & socket...');
      void queryClient.invalidateQueries();
      void window.clinic?.realtime?.connect?.();
    });
    // Sync renumbered a token / MR number: tell the counter so the patient gets a new slip.
    const offRenumber = window.clinic.settings?.onSyncRenumber?.((info) => {
      const what = info.entity === 'Token' ? `Token #${info.oldNumber}${info.date ? ` (${info.date})` : ''}` : `MR ${info.oldNumber}`;
      showAppToast({ type: 'error', message: `Sync changed ${what} to ${info.entity === 'Token' ? '#' : 'MR '}${info.newNumber}. Give the patient a new slip.` });
      void queryClient.invalidateQueries();
    });
    return () => {
      offLan?.();
      offResume?.();
      offRenumber?.();
    };
  }, [queryClient]);

  return <>{children}<AppointmentToast /><AppToastHost /><UpdateBanner /></>;
}

export function AppProviders({ children }: PropsWithChildren): React.JSX.Element {
  const [mode, setMode] = useState<ColorMode>(() => {
    const savedMode = window.localStorage.getItem('clinic-color-mode');
    if (savedMode === 'dark' || savedMode === 'light') return savedMode;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
            staleTime: 30_000,
            gcTime: 300_000,
          },
        },
        mutationCache: new MutationCache({
          onSuccess: (_data, _vars, _ctx, mutation) => {
            const meta = mutation.meta;
            if (meta?.silent || !meta?.toast) return;
            showAppToast({ type: 'success', message: meta.toast });
          },
          onError: (error, _vars, _ctx, mutation) => {
            const meta = mutation.meta;
            if (meta?.silent || meta?.errorToast === false) return;
            const fromErr = error instanceof Error ? error.message.trim() : '';
            const fallback = typeof meta?.errorToast === 'string' ? meta.errorToast : '';
            const message = fromErr || fallback;
            if (message) showAppToast({ type: 'error', message });
          },
        }),
      }),
  );
  const colorMode = useMemo(
    () => ({
      mode,
      toggleColorMode: () => {
        setMode((currentMode) => {
          const nextMode = currentMode === 'light' ? 'dark' : 'light';
          window.localStorage.setItem('clinic-color-mode', nextMode);
          return nextMode;
        });
      },
    }),
    [mode],
  );

  const [trpcClient] = useState(() =>
    trpc.createClient({
      links: [
        httpBatchLink({
          url: 'http://127.0.0.1:3333/trpc',
          fetch: async (url, options) => {
            const base = (await window.clinic?.getApiUrl?.()) || 'http://127.0.0.1:3333';
            const resolvedUrl = String(url).replace(/http:\/\/127\.0\.0\.1:3333/, base.replace(/\/+$/, ''));
            return fetch(resolvedUrl, options);
          },
          headers: () => {
            const token = window.localStorage.getItem('clinic-auth-token');
            return token ? { Authorization: `Bearer ${token}` } : {};
          },
        }),
      ],
    }),
  );

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <ColorModeContext.Provider value={colorMode}>
          <ThemeRegistry>
            <AuthProvider>
              <DatabaseModeProvider>
                <LicenseModulesProvider>
                  <UpdateProvider>
                    <SyncProvider>
                      <RealtimeBootstrap>{children}</RealtimeBootstrap>
                    </SyncProvider>
                  </UpdateProvider>
                </LicenseModulesProvider>
              </DatabaseModeProvider>
            </AuthProvider>
          </ThemeRegistry>
        </ColorModeContext.Provider>
      </QueryClientProvider>
    </trpc.Provider>
  );
}
