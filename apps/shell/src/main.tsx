import React, { useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import {
  BrowserRouter,
  Routes,
  Route,
  useLocation,
  useNavigationType,
  createRoutesFromChildren,
  matchRoutes,
} from 'react-router-dom';
import * as Sentry from '@sentry/react';
import {
  makeFetchTransport,
  makeMultiplexedTransport,
  moduleMetadataIntegration,
  setMeasurement,
} from '@sentry/browser';
import { onCLS, onFCP, onLCP, onTTFB, onINP } from 'web-vitals';
import App from './App';

Sentry.init({
  // Shell / fallback DSN — receives any event not matched to an MFE project
  dsn: import.meta.env.VITE_SENTRY_DSN || '',

  integrations: [
    // Reads bundle metadata injected by @sentry/vite-plugin into each remote
    // MFE's build, and attaches it to matching stack frames on error events.
    moduleMetadataIntegration(),

    Sentry.reactRouterV6BrowserTracingIntegration({
      useEffect,
      useLocation,
      useNavigationType,
      createRoutesFromChildren,
      matchRoutes,
      // Don't cancel the pageload span when the tab goes to background.
      // The default (true) closes the span immediately on visibilitychange,
      // which kills it before LCP/FCP/CLS/TTFB PerformanceObserver callbacks
      // have a chance to flush their measurements onto the span.
      markBackgroundSpan: false,
    }),

    Sentry.replayIntegration(),
  ],

  // makeMultiplexedTransport routes each envelope to the DSN found in the
  // module_metadata of the MFE bundle that produced the error.
  // Falls back to the default DSN above when no metadata is present
  // (e.g. errors originating in the shell itself).
  transport: makeMultiplexedTransport(
    makeFetchTransport,
    ({ getEvent }) => {
      // Check error events first, then transaction events (which carry
      // Web Vitals measurements and custom MFE spans).
      // Transactions without MFE stack frames (e.g. page-load vitals) fall
      // through to the default shell DSN — correct since vitals are page-level.
      const event = getEvent(['event']) ?? getEvent(['transaction']);
      const frames = event?.exception?.values?.[0]?.stacktrace?.frames;

      if (frames) {
        // Walk frames from the inside out; the last frame with metadata is
        // the most-specific MFE bundle. Return it as the routing target.
        const match = [...frames]
          .reverse()
          .find((f) => f.module_metadata?.dsn);

        if (match) {
          return [
            {
              dsn: match.module_metadata.dsn,
              // Pass release through if it was injected too
              ...(match.module_metadata.release
                ? { release: match.module_metadata.release }
                : {}),
            },
          ];
        }
      }

      // No MFE metadata found — send to the fallback (shell) project
      return [];
    },
  ),

  // Capture 100% of traces — tune down in production
  tracesSampleRate: 1.0,
  tracePropagationTargets: ['localhost'],

  // Session replay at 100% for local visibility
  replaysSessionSampleRate: 1.0,
  replaysOnErrorSampleRate: 1.0,

  environment: import.meta.env.MODE,
});

// Explicitly capture Web Vitals using the web-vitals library and attach them
// to the active root span via setMeasurement. This is a reliable fallback for
// environments (Vite dev mode) where Sentry's internal PerformanceObserver
// may not flush measurements before the pageload span closes.
onTTFB(m => setMeasurement('ttfb', m.value, 'millisecond'));
onFCP(m => setMeasurement('fcp', m.value, 'millisecond'));
// reportAllChanges so we capture the earliest LCP/CLS values while the
// pageload span is still open, rather than waiting for finalization.
onLCP(m => setMeasurement('lcp', m.value, 'millisecond'), { reportAllChanges: true });
onCLS(m => setMeasurement('cls', m.value, ''), { reportAllChanges: true });
onINP(m => setMeasurement('inp', m.value, 'millisecond'), { reportAllChanges: true });

const SentryRoutes = Sentry.withSentryReactRouterV6Routing(Routes);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <SentryRoutes>
        <Route path="/" element={<App />} />
        <Route path="*" element={<App />} />
      </SentryRoutes>
    </BrowserRouter>
  </React.StrictMode>
);
