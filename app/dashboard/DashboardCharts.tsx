import { useId } from "react";
import { publicationEngagement, type DashboardPost } from "@/lib/dashboard";

const series = [
  { key: "likes", label: "Likes / reactions", color: "var(--studio-chart-likes)" },
  { key: "comments", label: "Comments", color: "var(--studio-chart-comments)" },
  { key: "shares", label: "Shares", color: "var(--studio-chart-shares)" },
] as const;

export default function DashboardCharts({ posts, loading }: { posts: DashboardPost[]; loading: boolean }) {
  const id = useId();
  const points = publicationEngagement(posts);
  const hasMetrics = points.some((point) => series.some(({ key }) => point[key].value !== null));
  const maximum = points.reduce((max, point) => Math.max(max, ...series.map(({ key }) => point[key].value ?? 0)), 0);
  const max = Math.max(3, Math.ceil(maximum / 3) * 3);
  const start = points.length ? Date.parse(points[0].date) : 0;
  const end = points.length ? Date.parse(points[points.length - 1].date) : 0;
  const x = (date: string) => end === start ? 365 : 48 + (Date.parse(date) - start) / (end - start) * 634;
  const y = (value: number) => 200 - value / max * 165;
  const ticks = points.filter((_, index) => index === 0 || index === points.length - 1 || index % Math.ceil(points.length / 4) === 0);
  const facebook = posts.filter((post) => post.platform === "facebook").length;
  const instagram = posts.length - facebook;
  const circumference = 2 * Math.PI * 58;
  const fbArc = posts.length ? facebook / posts.length * circumference : 0;
  return (
    <div className="studio-chart-grid">
      <section className="studio-chart-panel" aria-labelledby={`${id}-performance-title`}>
        <div className="studio-chart-summary">
          <h2 id={`${id}-performance-title`}>Post performance</h2>
          <span className="studio-pill">Loaded posts only</span>
        </div>
        <p className="studio-chart-note">Lifetime engagement grouped by publication date (UTC), not engagement earned each day. Partial reporting days sum available counts only.</p>
        <div className="studio-chart-legend">{series.map((item) => <span key={item.key}><i style={{ background: item.color }} aria-hidden="true" />{item.label}</span>)}</div>
        {!hasMetrics ? <div className="studio-chart-empty">{loading ? "Loading post performance..." : "No available engagement statistics to chart. Connect an account or load more posts."}</div> : <>
          <svg viewBox="0 0 720 250" className="mt-3 w-full" role="img" aria-labelledby={`${id}-line-title ${id}-line-description`}>
            <title id={`${id}-line-title`}>Lifetime engagement by publication date</title>
            <desc id={`${id}-line-description`}>Likes, comments and shares for loaded posts. Missing metrics create gaps, not zeros. Exact values and reporting coverage are in the data table below.</desc>
            {[0, 1, 2, 3].map((tick) => <g key={tick}>
              <line x1="48" x2="682" y1={y(max * tick / 3)} y2={y(max * tick / 3)} stroke="#e6ecee" strokeDasharray="4 5" />
              <text x="38" y={y(max * tick / 3) + 4} textAnchor="end" fontSize="10" fill="var(--studio-muted)">{Math.round(max * tick / 3).toLocaleString()}</text>
            </g>)}
            {series.map(({ key, color, label }) => {
              let connected = false;
              const path = points.map((point) => {
                const value = point[key].value;
                if (value === null) { connected = false; return ""; }
                const command = connected ? "L" : "M";
                connected = true;
                return `${command}${x(point.date).toFixed(2)},${y(value).toFixed(2)}`;
              }).join(" ");
              return <g key={key} data-series={key}>
                <path d={path} fill="none" stroke={color} strokeWidth="2.5" strokeLinejoin="round" />
                {points.map((point) => point[key].value !== null && <circle key={point.date} cx={x(point.date)} cy={y(point[key].value)} r="3.5" fill={color}>
                  <title>{point.date}: {label} {point[key].value.toLocaleString()} ({point[key].available} of {point.posts} posts reporting)</title>
                </circle>)}
              </g>;
            })}
            {ticks.map((point) => <text key={point.date} x={x(point.date)} y="228" textAnchor="middle" fontSize="10" fill="var(--studio-muted)">{point.date.slice(5)}</text>)}
            <text x="365" y="248" textAnchor="middle" fontSize="10" fill="var(--studio-muted)">Publication date (UTC)</text>
          </svg>
          <details className="studio-chart-data"><summary>View chart data and coverage</summary>
            <div className="overflow-x-auto"><table>
              <caption className="sr-only">Exact lifetime engagement grouped by UTC publication date</caption>
              <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Posts</th>{series.map((item) => <th scope="col" key={item.key}>{item.label}</th>)}</tr></thead>
              <tbody>{points.map((point) => <tr key={point.date}><th scope="row">{point.date}</th><td>{point.posts}</td>
                {series.map(({ key }) => <td key={key}>{point[key].value === null ? "Unavailable" : point[key].value.toLocaleString()} <span>({point[key].available}/{point.posts} reporting)</span></td>)}
              </tr>)}</tbody>
            </table></div>
          </details>
        </>}
      </section>
      <section className="studio-chart-panel" aria-labelledby={`${id}-network-title`}>
        <h2 id={`${id}-network-title`}>Posts by network</h2>
        <p className="studio-chart-note">The mix of published posts currently loaded.</p>
        {!posts.length ? <div className="studio-chart-empty">{loading ? "Loading connected networks..." : "No loaded posts yet."}</div> : <svg viewBox="0 0 180 180" className="studio-donut" role="img" aria-labelledby={`${id}-donut-title`}>
          <title id={`${id}-donut-title`}>{facebook} Facebook posts and {instagram} Instagram posts, {posts.length} loaded in total</title>
          <circle cx="90" cy="90" r="58" fill="none" stroke="#eef3f4" strokeWidth="22" />
          <circle cx="90" cy="90" r="58" fill="none" stroke="var(--studio-chart-likes)" strokeWidth="22" strokeDasharray={`${fbArc} ${circumference}`} transform="rotate(-90 90 90)" />
          <circle cx="90" cy="90" r="58" fill="none" stroke="var(--studio-chart-comments)" strokeWidth="22" strokeDasharray={`${circumference - fbArc} ${circumference}`} strokeDashoffset={-fbArc} transform="rotate(-90 90 90)" />
          <text x="90" y="91" textAnchor="middle" fontSize="28" fontWeight="700" fill="var(--studio-navy)">{posts.length.toLocaleString()}</text>
          <text x="90" y="109" textAnchor="middle" fontSize="10" fill="var(--studio-muted)">loaded posts</text>
        </svg>}
        <div className="studio-network-row"><span><i className="studio-network-badge" aria-hidden="true">f</i>Facebook</span><strong>{facebook}</strong></div>
        <div className="studio-network-row"><span><i className="studio-network-badge instagram" aria-hidden="true">ig</i>Instagram</span><strong>{instagram}</strong></div>
      </section>
    </div>
  );
}
