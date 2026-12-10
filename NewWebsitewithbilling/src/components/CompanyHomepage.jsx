import Navbar from './Navbar';
import Hero from './Hero';

const sectionLinks = [
  { label: 'Home', href: '#home' },
  { label: 'About Us', href: '#about' },
  { label: 'Machinery', href: '#gallery' },
  { label: 'Clients', href: '#clients' },
  { label: 'Contact Us', href: '#contact' }
];

const machines = [
  {
    name: 'CNC turning centre',
    quantity: 1,
    image: '/assets/company/cnc-machine-illustration.webp',
    imageAlt: 'Enclosed CNC turning centre with a side-mounted control panel'
  },
  {
    name: 'Traub automatic lathes',
    quantity: 3,
    image: '/assets/company/traub-machine-illustration.webp',
    imageAlt: 'Traub-style automatic lathe with an exposed spindle and handwheel'
  }
];

const clients = [
  ['Accurate Products Corporation Private Limited', 'Thirumudivakkam'],
  ['Thirumala Press Components Private Limited', 'Gerugambakkam'],
  ['Microfits', 'Pattravakkam'],
  ['Hitech Elastro Seals', 'Thirumullaivoyal'],
  ['SRP Gears Pvt Ltd', 'Ambattur Industrial Estate'],
  ['Sakthi Industries', 'Ambattur']
];

export default function CompanyHomepage({ company, pages, navigation, temporaryBrand, onOpenQuote }) {
  const name = company.display_name || company.company_name || 'Sri Sakthi Industries';

  return (
    <div className="company-profile">
      <Navbar company={company} pages={pages} navigation={navigation} sectionLinks={sectionLinks}
        logoContainsName={temporaryBrand} onOpenQuote={onOpenQuote} />
      <main>
        <Hero onOpenQuote={onOpenQuote} hero={{
          badge_text: 'Sri Sakthi Industries · Chennai',
          headline: 'Precision machined components',
          subheadline: 'Machined components and machinery subassemblies for automotive and general engineering applications.',
          primary_cta_text: 'Request a quote',
          secondary_cta_text: 'Learn more',
          secondary_cta_link: '#about'
        }} />

        <section id="about" className="company-section company-about">
          <div className="industrial-container company-split">
            <div>
              <p className="industrial-kicker">About us</p>
              <h2>Precision engineering in Ambattur</h2>
            </div>
            <div className="company-prose">
              <p>{name} manufactures precision machined components and subassemblies to customer specifications.</p>
              <p>Our Chennai facility combines machining equipment, inspection instruments, and experienced personnel to develop components for specific engineering applications.</p>
              <p>ISO certified and MSME registered.</p>
            </div>
          </div>
        </section>

        <section id="gallery" className="company-section company-gallery" aria-labelledby="machinery-title">
          <div className="industrial-container">
            <h2 id="machinery-title">Machinery</h2>
            <ul className="company-machines" role="list">
              {machines.map(({ name, quantity, image, imageAlt }) => (
                <li key={name}>
                  <img src={image} alt={imageAlt} width="900" height="600" loading="lazy" />
                  <div className="company-machine-details">
                    <h3>{name}</h3>
                    <p className="company-machine-quantity">
                      <strong>{quantity}</strong> {quantity === 1 ? 'machine' : 'machines'}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="company-machine-image-note">Illustrative images</p>
          </div>
        </section>

        <section id="clients" className="company-section company-clients">
          <div className="industrial-container company-split">
            <h2>Clients</h2>
            <ul>
              {clients.map(([client, locality]) => (
                <li key={client}><strong>{client}</strong><span>{locality}</span></li>
              ))}
            </ul>
          </div>
        </section>

        <section id="contact" className="company-section company-contact">
          <div className="industrial-container company-split">
            <div>
              <p className="industrial-kicker">Contact us</p>
              <h2>Get in touch</h2>
              <div className="industrial-actions mt-6">
                <button type="button" className="industrial-button industrial-button-primary" onClick={onOpenQuote}>Request a quote</button>
                <a className="industrial-button industrial-button-outline" href="https://wa.me/919710682575">WhatsApp</a>
              </div>
            </div>
            <address className="company-address">
              <a href="mailto:srisakthiau@gmail.com">srisakthiau@gmail.com</a>
              <a href="tel:+919710682575">+91 97106 82575</a>
              <a href="tel:+919841503296">+91 98415 03296</a>
              <a href="https://www.google.com/maps/search/?api=1&query=13.1075735%2C80.1548509">Plot No. 3, 11th Kamarajar Road, TASS Industrial Estate, Ambattur, Chennai 600098</a>
            </address>
          </div>
        </section>
      </main>
      <footer className="company-footer">
        <div className="industrial-container">
          <span>{name}</span>
        </div>
      </footer>
    </div>
  );
}
