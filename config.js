// The matchmaking service only introduces two phones to each other (it relays
// their connection offers). Game data then goes directly between the phones.
// Swap this for your own https://github.com/peers/peerjs-server if you like.
window.TABLE_CONFIG = {
  broker: 'wss://0.peerjs.com/peerjs?key=peerjs',
  // Each tells a phone its own outside address. Two, so one can be down, and because comparing their answers
  // shows whether this network lets friends far away connect (Net.check). Keep them as separate entries.
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }],
};
