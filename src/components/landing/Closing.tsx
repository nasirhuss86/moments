import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useSession } from '../../stores/session';
import { Media } from './Media';
import { useScrollProgress } from './scroll';

/**
 * Closing scene before the footer: the "final" portrait (violet/pink light) settles in
 * as it scrolls into view, with the last call to action over the bottom of it.
 */
export function Closing() {
  const signedIn = useSession((s) => s.status === 'ready');
  const ref = useScrollProgress<HTMLElement>(undefined, { enter: true });
  return (
    <section ref={ref} className="lp-closing" aria-labelledby="lp-closing-title">
      <div className="lp-closing-stage">
        <Media name="final" className="lp-closing-media" fallback={<div className="lp-closing-glow" aria-hidden />} />
        <div className="lp-closing-shade" aria-hidden />
        <div className="lp-closing-copy" data-reveal>
          <span className="lp-k18">Start today</span>
          <h2 id="lp-closing-title" className="lp-t88">
            Keep what matters. Only you can see it.
          </h2>
          <div className="lp-closing-cta">
            {signedIn ? (
              <Link to="/" className="lp-nav-pill lp-nav-pill-solid lp-closing-btn">
                Open your library <ArrowRight size={18} />
              </Link>
            ) : (
              <>
                <Link to="/signup" className="lp-nav-pill lp-nav-pill-solid lp-closing-btn">
                  Get started <ArrowRight size={18} />
                </Link>
                <Link to="/login" className="lp-nav-pill lp-closing-btn">
                  Sign in
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
