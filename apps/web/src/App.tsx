import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes, Link } from 'react-router-dom';
import Home from './screens/Home';
import { Toaster } from './ui/toast';
import { LogoMark } from './ui/art';

const Room = lazy(() => import('./screens/Room'));
const DesignPage = import.meta.env.DEV ? lazy(() => import('./dev/DesignPage')) : null;
const Sandbox = import.meta.env.DEV ? lazy(() => import('./dev/Sandbox')) : null;

function Loading() {
  return (
    <div className="game-loading">
      <LogoMark size={56} />
    </div>
  );
}

function NotFound() {
  return (
    <div className="game-loading">
      <LogoMark size={56} />
      <p className="muted">There's nothing on this part of the map.</p>
      <Link className="btn btn--primary" to="/">
        Back home
      </Link>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/room/:code" element={<Room />} />
          {DesignPage && <Route path="/design/:screen?" element={<DesignPage />} />}
          {Sandbox && <Route path="/sandbox" element={<Sandbox />} />}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toaster />
    </BrowserRouter>
  );
}
