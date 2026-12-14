import Link from "next/link";
import { BrandMark } from "../../components/brand/BrandMark";

export default function Footer() {
  return (
    <footer className="landing-footer">
      <div className="landing-wrap landing-footer-inner">
        <div className="landing-footer-top">
          <Link href="/" className="landing-brand" aria-label="Buildsys home">
            <BrandMark size={24} />
            <span>Buildsys</span>
          </Link>
          <p className="landing-footer-tagline">Build systems to understand them.</p>
          <nav className="landing-footer-links" aria-label="Footer">
            <a href="#library">Library</a>
            <a href="#mcp">MCP</a>
            <Link href="/workspace">Workspace</Link>
            <a href="https://github.com/ParthKadam11/Archflow" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        </div>
        <div className="landing-footer-bottom">
          <span>© 2026 Buildsys</span>
          <span className="landing-footer-endpoint">mcp.buildsys.xyz</span>
        </div>
      </div>
    </footer>
  );
}
