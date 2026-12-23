import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Route, Router, Switch, useSearch } from 'wouter';
import { FeedbackHost } from './account/Feedback';
import { SignIn } from './account/SignIn';
import { onSignedOut } from './lib/api';
import { forgetMe, keepAhead, useMe } from './lib/data';
import { useLeaving } from './lib/leaving';
import { mount } from './lib/mount';
import { Library } from './library/Library';
import { Study } from './study/Study';
import { Mishap } from './ui/Mishap';
import { Toaster } from './ui/Toast';

const Bring = lazy(() => import('./bring/Bring').then((m) => ({ default: m.Bring })));
const Connect = lazy(() => import('./account/Connect').then((m) => ({ default: m.Connect })));
const Declaration = lazy(() => import('./library/Declaration').then((m) => ({ default: m.Declaration })));
const HandsFree = lazy(() => import('./talk/HandsFree').then((m) => ({ default: m.HandsFree })));
const IdeaPage = lazy(() => import('./library/IdeaPage').then((m) => ({ default: m.IdeaPage })));
const MapPage = lazy(() => import('./map/MapPage').then((m) => ({ default: m.MapPage })));
const Predictions = lazy(() => import('./predictions/Predictions').then((m) => ({ default: m.Predictions })));
const ReadPage = lazy(() => import('./library/ReadPage').then((m) => ({ default: m.ReadPage })));
const Settings = lazy(() => import('./account/Settings').then((m) => ({ default: m.Settings })));
const TopicPage = lazy(() => import('./library/TopicPage').then((m) => ({ default: m.TopicPage })));

export function App() {
  const { data: me, isError, isPending } = useMe(), [out, setOut] = useState(false), known = useRef(true);
  // Only the first refusal clears what was known. The next ones come while the sign-in page is already waiting for whoever comes in.
  useEffect(() => onSignedOut(() => { if (known.current) { known.current = false; forgetMe(); setOut(true); } }), []);
  useEffect(() => { if (me) { known.current = true; setOut(false); } }, [me?.email]);
  useLeaving(!!me && !out);
  useEffect(() => { if (!me || out) return; const t = setTimeout(() => void keepAhead().catch(() => {}), 9000); return () => clearTimeout(t); }, [me?.email, out]);
  if (out || (isError && !me)) return <SignIn />;
  if (isPending && !me) return null;
  return <Router base={mount.slice(0, -1)}>
    <Mishap><Suspense>
      <Switch>
        <Route path="/library" component={Library} />
        <Route path="/map" component={MapPage} />
        <Route path="/topic/:id">{(p) => <TopicPage key={p.id} id={p.id} />}</Route>
        <Route path="/read/:id">{(p) => <ReadPage key={p.id} id={p.id} />}</Route>
        <Route path="/idea/:id">{(p) => <IdeaPage key={p.id} id={p.id} />}</Route>
        <Route path="/study/:topic">{(p) => <Study key={p.topic} topic={p.topic} />}</Route>
        <Route path="/declaration" component={Declaration} />
        <Route path="/hands-free" component={HandsFree} />
        <Route path="/bring" component={Bring} />
        <Route path="/connect" component={Connect} />
        <Route path="/predictions" component={Predictions} />
        <Route path="/settings/:part?">{(p) => <Settings part={p.part} />}</Route>
        <Route><Today /></Route>
      </Switch>
    </Suspense></Mishap>
    <FeedbackHost />
    <Toaster />
  </Router>;
}
/** `?q=` is the question a notification asked. `?more` goes past today's plan. */
const Today = () => { const at = new URLSearchParams(useSearch()), more = at.has('more'), first = at.get('q') ?? undefined; return <Study key={`${more}${first}`} more={more} first={first} />; };
