export default function Hero({ hero, onOpenQuote }) {
  const image = hero.bg_image_url && hero.bg_image_url !== '/assets/backgroundcnc.jpg'
    ? hero.bg_image_url
    : '/assets/cnc-machining-hero.webp';
  const stats = [1, 2, 3, 4]
    .map((index) => ({
      value: hero['stat' + index + '_value'],
      label: hero['stat' + index + '_label']
    }))
    .filter(({ value, label }) => value && label);

  return (
    <section id="home" className="machining-hero">
      <div className="machining-stage">
        <img className="machining-image" src={image} alt="" fetchPriority="high" />
        <div className="industrial-container machining-content">
          {hero.badge_text && <p className="industrial-kicker">{hero.badge_text}</p>}
          <h1>{hero.headline}</h1>
          <p className="machining-description">{hero.subheadline}</p>
          <div className="industrial-actions">
            <button type="button" className="industrial-button industrial-button-primary" onClick={onOpenQuote}>
              {hero.primary_cta_text}
            </button>
            <a className="industrial-button industrial-button-outline" href={hero.secondary_cta_link || '#services'}>
              {hero.secondary_cta_text}
            </a>
          </div>
        </div>
      </div>
      {stats.length > 0 && (
        <dl className="industrial-container machining-stats">
          {stats.map(({ value, label }, index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
