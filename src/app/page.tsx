const endpoints = [
  ["POST", "/api/leads", "Create a lead (merges into an existing open lead for the same phone)"],
  ["GET", "/api/leads", "List leads: ?status=&source=&limit=&cursor="],
  ["GET", "/api/leads/:id", "Get one lead with its notes timeline"],
  ["PATCH", "/api/leads/:id", "Change status and/or add a note"],
];

export default function Home() {
  return (
    <main>
      <h1>Leads API</h1>
      <p>
        One place for every real estate lead: website forms, Instagram, Facebook ads, phone calls and referrals.
        Every request needs an API key in the <code>x-api-key</code> header.
      </p>
      <table>
        <thead>
          <tr>
            <th>Method</th>
            <th>Path</th>
            <th>What it does</th>
          </tr>
        </thead>
        <tbody>
          {endpoints.map(([method, path, description]) => (
            <tr key={method + path}>
              <td><code>{method}</code></td>
              <td><code>{path}</code></td>
              <td>{description}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Example</h2>
      <pre>{`curl -X POST $BASE_URL/api/leads \
  -H "x-api-key: $API_KEY" -H "Content-Type: application/json" \
  -d '{"name":"Priya Sharma","phone":"(416) 555-0123","source":"instagram"}'`}</pre>
      <p>See the README in the GitHub repository for full documentation.</p>
    </main>
  );
}
