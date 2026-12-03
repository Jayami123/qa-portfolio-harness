/**
 * The body of the https /.well-known/matrix/client: exactly `m.homeserver`, nothing else. Element X reported that a body with
 * a duplicate or extra field made the SDK ignore base_url (element-x-android issue 5081), and a bare `{"base_url": ...}` does
 * not work (issue 1074). `JSON.stringify` keeps it on one line with no whitespace.
 */
export function renderWellKnownBody(httpsUrl: string): string {
  return JSON.stringify({ "m.homeserver": { base_url: httpsUrl.replace(/\/+$/, "") } });
}

/** An nginx single-quoted string: the body is JSON, so it has double quotes and no single quote or backslash. */
function nginxQuote(text: string): string {
  if (/['\\\r\n]/.test(text)) {
    throw new Error("the well-known body cannot be written into the nginx config (unexpected character)");
  }
  return `'${text}'`;
}

/**
 * The server block mounted as /etc/nginx/conf.d/default.conf in the synapse-tls container. It answers the well-known path
 * itself (the https address; Synapse's own answer says http) and proxies everything else to Synapse. Written on every up.
 * `x_forwarded: true` is already set on the Synapse listener by qa-overrides.yaml.
 */
export function renderTlsFrontConfig(opts: { httpsUrl: string }): string {
  const body = renderWellKnownBody(opts.httpsUrl);
  return `# Written by qa-portfolio-harness on every up. Edits are overwritten.
server {
  listen 8443 ssl;
  ssl_certificate     /tls/leaf.crt;
  ssl_certificate_key /tls/leaf.key;
  ssl_protocols       TLSv1.2 TLSv1.3;
  location = /.well-known/matrix/client {
    default_type application/json;
    add_header Access-Control-Allow-Origin * always;
    return 200 ${nginxQuote(body)};
  }
  location / {
    proxy_pass http://synapse:8008;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    client_max_body_size 50M;
  }
}
`;
}
