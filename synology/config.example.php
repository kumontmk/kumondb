<?php
// Copy to config.php on your Synology NAS inside /volume1/web/kumon-audio/
// NEVER commit your real config.php with a production stream_secret to GitHub.
if (!defined('KUMON_AUDIO_API')) {
    http_response_code(403);
    exit;
}

return [
    'audio_root'       => '/volume1/KumonAudio',
    'firebase_db_url'  => 'https://kumondb-f4377-default-rtdb.firebaseio.com',
    // Public Firebase Web API key used for server-side ID token verification (accounts:lookup)
    'firebase_api_key' => 'AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA',
    // Generate a 64-char random hex secret (e.g. openssl rand -hex 32)
    'stream_secret'    => 'REPLACE_WITH_64_CHAR_RANDOM_HEX_SECRET',
    'ticket_ttl_sec'  => 43200, // 12 hours
    'allowed_origins' => [
        'https://kumontmk.github.io',
        'http://localhost',
        'http://127.0.0.1',
    ],
];
