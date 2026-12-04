// 📱 ui.324: Digital Asset Links for the Android app (Ember for Seeker). Served at /.well-known/assetlinks.json so a Mobile Wallet
// Adapter wallet can verify the app's identity ("embercurve.fun" + this package + this signing key, instead of Phantom's red
// "identity could not be verified") and Android can open https://embercurve.fun/t/<mint> links in the app.
// Env: ANDROID_APP_PACKAGE (fun.embercurve.app) · ANDROID_APP_SHA256: comma list of the signing keys' SHA-256 fingerprints
// ("AA:BB:…", 32 pairs; EAS: `eas credentials` → Android → the keystore's SHA256). No fingerprint: an empty statement list.
const FP = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
export function assetLinks({ pkg = process.env.ANDROID_APP_PACKAGE, sha = process.env.ANDROID_APP_SHA256 } = {}) {
  const name = String(pkg || 'fun.embercurve.app').trim();
  const prints = String(sha || '').split(/[,\s]+/).map(s => s.trim().toUpperCase().replace(/[^0-9A-F:]/g, '')).filter(s => FP.test(s));
  if (!prints.length) return [];
  return [{ relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'], target: { namespace: 'android_app', package_name: name, sha256_cert_fingerprints: prints } }];
}
