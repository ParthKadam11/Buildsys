import Landing from "../features/landing/Landing";
import { measureCacheAsideDbLoad, measureHero } from "../features/landing/heroMeasurements";
import "../features/landing/landing.css";

export default function Home() {
  return <Landing heroPoints={measureHero()} cachedDbLoadPct={measureCacheAsideDbLoad()} />;
}
