import Link from "next/link";
import { BrandMark } from "../../components/brand/BrandMark";

const COLUMNS = [
  {
    title: "Explore",
    links: [
      { label: "Library", href: "#library" },
      { label: "MCP", href: "#mcp" },
      { label: "Learn", href: "#learn" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Product",
    links: [
      { label: "Workspace", href: "/workspace" },
      { label: "GitHub", href: "https://github.com/ParthKadam11/Archflow" },
    ],
  },
] as const;

export default function Footer() {
  return (
    <footer className="landing-footer">
      <div className="landing-wrap landing-footer-inner">
        <div className="landing-footer-grid">
          <div className="landing-footer-brandcol">
            <Link href="/" className="landing-brand" aria-label="Buildsys home">
              <BrandMark size={24} />
              <span>Buildsys</span>
            </Link>
            <p className="landing-footer-tagline">Build systems to understand them.</p>
            <p className="landing-footer-copy">© 2026 Buildsys. All rights reserved.</p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} className="landing-footer-col" aria-label={column.title}>
              <h3 className="landing-footer-col-title">{column.title}</h3>
              <ul className="landing-footer-links">
                {column.links.map((link) => (
                  <li key={link.label}>
                    {link.href.startsWith("/") ? (
                      <Link href={link.href}>{link.label}</Link>
                    ) : link.href.startsWith("http") ? (
                      <a href={link.href} target="_blank" rel="noreferrer">
                        {link.label}
                      </a>
                    ) : (
                      <a href={link.href}>{link.label}</a>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="landing-footer-col">
            <h3 className="landing-footer-col-title">Connect</h3>
            <p className="landing-footer-endpoint-label">MCP endpoint</p>
            <p className="landing-footer-endpoint">mcp.buildsys.xyz</p>
          </div>
        </div>

        <div className="landing-footer-bottom">
          <a href="#top" className="landing-footer-backtop">
            Back to top
          </a>
        </div>

        <div className="landing-footer-watermark" aria-hidden="true">
          Buildsys
        </div>
      </div>
    </footer>
  );
}
