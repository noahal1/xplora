import { useMemo, useState } from "react";
import type { TFunction } from "i18next";
import type { MediaItem } from "../../../types";

interface TasteReelProps {
  movies: MediaItem[];
  t: TFunction;
}

const FRAME_COUNT = 6;

/** One film frame: poster when available, full title as the fallback plate. */
function ReelFrame({ movie }: { movie: MediaItem }) {
  const [imgFailed, setImgFailed] = useState(false);
  const showPoster = movie.poster_url && !imgFailed;

  return (
    <figure className="reel-frame" title={movie.title}>
      {showPoster ? (
        <img
          src={movie.poster_url!}
          alt={movie.title}
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="reel-frame-fallback" aria-hidden="true">
          <span className="reel-frame-title">{movie.title}</span>
        </span>
      )}
      <figcaption className="reel-frame-number">{movie.rating.toFixed(1)}</figcaption>
    </figure>
  );
}

/** A filmstrip of the user's highest-rated watched films — the AI's evidence. */
export function TasteReel({ movies, t }: TasteReelProps) {
  const frames = useMemo(() => {
    const byRating = [...movies].sort((a, b) => b.rating - a.rating);
    const picked = byRating.slice(0, FRAME_COUNT);
    return Array.from({ length: FRAME_COUNT }, (_, i) => picked[i] ?? null);
  }, [movies]);

  const framesMarkup = frames.map((movie, i) =>
    movie ? (
      <ReelFrame movie={movie} key={i} />
    ) : (
      <figure className="reel-frame reel-frame-empty" key={i} aria-hidden="true" />
    )
  );

  return (
    <section className="taste-reel" aria-label={t("recommend.reel_label")}>
      <div className="reel-band">
        <div className="reel-perforations" aria-hidden="true" />
        <div className="reel-track no-scrollbar" aria-hidden="true">
          {framesMarkup}
        </div>
        <div className="reel-perforations" aria-hidden="true" />
        {/* Projector-light sweep; clipped to the band and hidden from assistive tech. */}
        <div className="reel-sweep" aria-hidden="true" />
      </div>
      <div className="reel-copy">
        <p className="reel-copy-title">{t("recommend.reel_title")}</p>
        <p className="reel-copy-desc">
          {t("recommend.reel_desc", { count: movies.length })}
        </p>
      </div>
    </section>
  );
}
