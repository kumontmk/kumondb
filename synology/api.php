<?php
/**
 * Kumon Audio Portal — Read-Only Synology Web Station API (PHP 8.2)
 *
 * Security layers:
 * 1. DSM Shared Folder: internal `http` user has Read-Only on /volume1/KumonAudio only.
 * 2. PHP open_basedir: locked to /volume1/web/kumon-audio:/volume1/KumonAudio:/tmp.
 * 3. Every request verifies student/admin access against Firebase RTDB or an HMAC-signed
 *    short-lived stream ticket whose secret lives only in local config.php (never in GitHub).
 * 4. Strict realpath() jail + audio-extension allowlist + RFC 7233 206 Range streaming.
 */
declare(strict_types=1);

define('KUMON_AUDIO_API', true);

$configPath = __DIR__ . '/config.php';
if (!is_file($configPath)) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['ok' => false, 'error' => 'Missing config.php on NAS']);
    exit;
}
$CFG = require $configPath;

$AUDIO_ROOT      = rtrim($CFG['audio_root'] ?? '/volume1/KumonAudio', '/');
$FIREBASE_DB_URL = rtrim($CFG['firebase_db_url'] ?? 'https://kumondb-f4377-default-rtdb.firebaseio.com', '/');
$FIREBASE_API_KEY = trim((string)($CFG['firebase_api_key'] ?? 'AIzaSyB1VhQwGotEI8BHt8wp8FvtPpUY5FsI0qA'));
$STREAM_SECRET   = (string)($CFG['stream_secret'] ?? '');
$ALLOWED_ORIGINS = $CFG['allowed_origins'] ?? [
    'https://kumontmk.github.io',
    'http://localhost',
    'http://127.0.0.1',
];
$TICKET_TTL      = (int)($CFG['ticket_ttl_sec'] ?? 43200); // 12 hours
$ALLOWED_EXTS    = ['mp3', 'm4a', 'wav', 'ogg', 'aac'];

// Subject → folder name & level ladder (kept in sync with audio-portal-shared.js)
$EFL_LADDER = ['7A','6A','5A','4A','3A','2A','A','B','C','D','E','F','G','H','I','J','K','L','M','N','O'];
$ERP_CN_LADDER = [
    '7A','6A','5A','4A','3A','2A',
    'AI','AII','BI','BII','CI','CII','DI','DII','EI','EII','FI','FII','GI','GII','HI','HII',
    'II','III','J','K','L'
];
$SUBJECT_MAP = [
    'English EFL'    => ['folder' => 'EFL',     'ladder' => $EFL_LADDER],
    'English ERP'    => ['folder' => 'ERP',     'ladder' => $ERP_CN_LADDER],
    'Chinese (Trad)' => ['folder' => 'Chinese', 'ladder' => $ERP_CN_LADDER],
    'Chinese (Simp)' => ['folder' => 'Chinese', 'ladder' => $ERP_CN_LADDER],
];

// -----------------------------------------------------------------------------
// CORS & Headers
// -----------------------------------------------------------------------------
function apply_cors(array $allowedOrigins): void {
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '') {
        foreach ($allowedOrigins as $allowed) {
            if ($origin === $allowed || str_starts_with($origin, $allowed . ':')) {
                header('Access-Control-Allow-Origin: ' . $origin);
                header('Vary: Origin');
                break;
            }
        }
    }
    header('Access-Control-Allow-Methods: GET, HEAD, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, Range');
    header('Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges');
    header('X-Content-Type-Options: nosniff');
}

apply_cors($ALLOWED_ORIGINS);

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

function json_out(array $payload, int $status = 200): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function b64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function b64url_decode(string $data): string|false {
    $pad = strlen($data) % 4;
    if ($pad) $data .= str_repeat('=', 4 - $pad);
    return base64_decode(strtr($data, '-_', '+/'), true);
}

function http_get_json(string $url): array {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 8,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err  = curl_error($ch);
        curl_close($ch);
        if ($body === false) {
            return ['ok' => false, 'status' => 0, 'error' => $err ?: 'cURL failed', 'data' => null];
        }
        return ['ok' => $code >= 200 && $code < 300, 'status' => $code, 'data' => json_decode($body, true)];
    }
    $ctx = stream_context_create([
        'http' => ['timeout' => 8, 'ignore_errors' => true],
        'ssl'  => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $body = @file_get_contents($url, false, $ctx);
    $status = 0;
    if (isset($http_response_header[0]) && preg_match('#\s(\d{3})\s#', $http_response_header[0], $m)) {
        $status = (int)$m[1];
    }
    if ($body === false) {
        return ['ok' => false, 'status' => $status, 'error' => 'HTTP fetch failed', 'data' => null];
    }
    return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'data' => json_decode($body, true)];
}

function fetch_firebase_cached(string $cacheName, string $url, int $ttlSec, bool $bypassCache = false): array {
    $cacheFile = sys_get_temp_dir() . '/kumon_audio_' . md5($cacheName) . '.json';
    if (!$bypassCache && is_file($cacheFile) && (time() - filemtime($cacheFile)) < $ttlSec) {
        $raw = @file_get_contents($cacheFile);
        if ($raw !== false) {
            $parsed = json_decode($raw, true);
            if (is_array($parsed)) return $parsed;
        }
    }
    $res = http_get_json($url);
    if ($res['ok'] && $res['data'] !== null) {
        @file_put_contents($cacheFile, json_encode($res), LOCK_EX);
    }
    return $res;
}

function is_hidden_entry(string $name): bool {
    if ($name === '' || $name[0] === '.' || $name[0] === '@' || $name[0] === '#') return true;
    $low = strtolower($name);
    return in_array($low, ['thumbs.db', 'desktop.ini', 'eadir'], true);
}

function find_child_dir(string $parentDir, string $wanted): ?string {
    if (!is_dir($parentDir)) return null;
    $entries = @scandir($parentDir);
    if (!is_array($entries)) return null;
    $wantedLow = strtolower($wanted);
    // Exact or case-insensitive match first
    foreach ($entries as $entry) {
        if (is_hidden_entry($entry)) continue;
        if (is_dir($parentDir . '/' . $entry) && strtolower($entry) === $wantedLow) {
            return $entry;
        }
    }
    // Common Kumon alias fallback (AI <-> A1, AII <-> A2 for A-H)
    $alt = null;
    if (preg_match('/^([A-H])II$/i', $wanted, $m)) $alt = strtolower($m[1] . '2');
    elseif (preg_match('/^([A-H])I$/i', $wanted, $m)) $alt = strtolower($m[1] . '1');
    if ($alt !== null) {
        foreach ($entries as $entry) {
            if (is_hidden_entry($entry)) continue;
            if (is_dir($parentDir . '/' . $entry) && strtolower($entry) === $alt) {
                return $entry;
            }
        }
    }
    return null;
}

function make_stream_url(string $relPath, string $secret, int $ttl): string {
    $exp = time() + $ttl;
    $f   = b64url_encode($relPath);
    $sig = hash_hmac('sha256', $f . '|' . $exp, $secret);
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'https';
    $host   = $_SERVER['HTTP_HOST'] ?? 'kumon.synology.me:8443';
    $script = $_SERVER['SCRIPT_NAME'] ?? '/api.php';
    return $scheme . '://' . $host . $script . '?action=stream&f=' . rawurlencode($f) . '&exp=' . $exp . '&sig=' . $sig;
}

function list_audio_files(string $dir, string $relPrefix, array $allowedExts, string $secret, int $ttl): array {
    $entries = @scandir($dir);
    if (!is_array($entries)) return [];
    $files = [];
    foreach ($entries as $entry) {
        if (is_hidden_entry($entry)) continue;
        $full = $dir . '/' . $entry;
        if (!is_file($full)) continue;
        $ext = strtolower(pathinfo($entry, PATHINFO_EXTENSION));
        if (!in_array($ext, $allowedExts, true)) continue;
        $files[] = $entry;
    }
    natcasesort($files);
    $tracks = [];
    foreach (array_values($files) as $idx => $entry) {
        $full    = $dir . '/' . $entry;
        $relPath = $relPrefix . '/' . $entry;
        $stem    = pathinfo($entry, PATHINFO_FILENAME);
        $tracks[] = [
            'id'       => substr(sha1($relPath), 0, 16),
            'index'    => $idx + 1,
            'filename' => $entry,
            'title'    => $stem,
            'ext'      => strtolower(pathinfo($entry, PATHINFO_EXTENSION)),
            'size'     => (int)(@filesize($full) ?: 0),
            'relPath'  => $relPath,
            'url'      => make_stream_url($relPath, $secret, $ttl),
        ];
    }
    return $tracks;
}

function is_admin_only_folder(string $name): bool {
    $norm = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $name));
    return in_array($norm, ['ATDT', 'DTAT', 'AT', 'DT'], true);
}

function scan_folder_recursive(string $audioRoot, string $relDir, string $prefixLabel, array $allowedExts, string $secret, int $ttl, int $depth = 0): array {
    $abs = $audioRoot . '/' . $relDir;
    if (!is_dir($abs) || $depth > 3) return ['groups' => [], 'trackCount' => 0];
    $entries = @scandir($abs);
    if (!is_array($entries)) return ['groups' => [], 'trackCount' => 0];

    $groups = [];
    $total  = 0;

    $directTracks = list_audio_files($abs, $relDir, $allowedExts, $secret, $ttl);
    if (count($directTracks) > 0) {
        $groups[] = ['name' => $prefixLabel, 'tracks' => $directTracks];
        $total += count($directTracks);
    }

    $subdirs = [];
    foreach ($entries as $e) {
        if (is_hidden_entry($e)) continue;
        if (is_dir($abs . '/' . $e)) $subdirs[] = $e;
    }
    natcasesort($subdirs);

    foreach (array_values($subdirs) as $sub) {
        $childLabel = $prefixLabel !== '' ? ($prefixLabel . ' / ' . $sub) : $sub;
        $subScan = scan_folder_recursive($audioRoot, $relDir . '/' . $sub, $childLabel, $allowedExts, $secret, $ttl, $depth + 1);
        foreach ($subScan['groups'] as $g) {
            $groups[] = $g;
        }
        $total += $subScan['trackCount'];
    }
    return ['groups' => $groups, 'trackCount' => $total];
}

function scan_level_folder(string $audioRoot, string $folderName, string $actualLevelDir, array $allowedExts, string $secret, int $ttl): array {
    return scan_folder_recursive($audioRoot, $folderName . '/' . $actualLevelDir, '', $allowedExts, $secret, $ttl, 0);
}

function get_unlocked_levels(array $ladder, string $assignedLevel): array {
    $idx = array_search($assignedLevel, $ladder, true);
    if ($idx === false) {
        // Case-insensitive match
        foreach ($ladder as $i => $lv) {
            if (strcasecmp($lv, $assignedLevel) === 0) {
                $idx = $i;
                break;
            }
        }
    }
    if ($idx === false) return [$assignedLevel];
    return array_slice($ladder, 0, $idx + 1);
}

function http_post_json(string $url, array $payload): array {
    $encoded = json_encode($payload);
    if ($encoded === false) {
        return ['ok' => false, 'status' => 0, 'error' => 'JSON encode failed', 'data' => null];
    }
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $encoded,
            CURLOPT_HTTPHEADER     => ['Content-Type: application/json'],
            CURLOPT_TIMEOUT        => 8,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err  = curl_error($ch);
        curl_close($ch);
        if ($body === false) {
            return ['ok' => false, 'status' => 0, 'error' => $err ?: 'cURL failed', 'data' => null];
        }
        return ['ok' => $code >= 200 && $code < 300, 'status' => $code, 'data' => json_decode($body, true)];
    }
    $ctx = stream_context_create([
        'http' => [
            'method'        => 'POST',
            'header'        => "Content-Type: application/json\r\n",
            'content'       => $encoded,
            'timeout'       => 8,
            'ignore_errors' => true,
        ],
        'ssl'  => ['verify_peer' => true, 'verify_peer_name' => true],
    ]);
    $body = @file_get_contents($url, false, $ctx);
    $status = 0;
    if (isset($http_response_header[0]) && preg_match('#\s(\d{3})\s#', $http_response_header[0], $m)) {
        $status = (int)$m[1];
    }
    if ($body === false) {
        return ['ok' => false, 'status' => $status, 'error' => 'HTTP post failed', 'data' => null];
    }
    return ['ok' => $status >= 200 && $status < 300, 'status' => $status, 'data' => json_decode($body, true)];
}

/**
 * Cryptographically verifies a Firebase ID token against Google Identity Toolkit
 * (accounts:lookup) and returns the verified account record or null.
 */
function verify_firebase_id_token(string $idToken, string $apiKey): ?array {
    if ($idToken === '' || $apiKey === '') return null;
    $url = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' . rawurlencode($apiKey);
    $res = http_post_json($url, ['idToken' => $idToken]);
    if (!$res['ok'] || !is_array($res['data'])) return null;
    $users = $res['data']['users'] ?? null;
    if (!is_array($users) || empty($users[0]) || !is_array($users[0])) return null;
    return $users[0];
}

function get_bearer_token(): string {
    $hdr = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($hdr === '' && function_exists('apache_request_headers')) {
        $headers = apache_request_headers();
        if (is_array($headers)) {
            foreach ($headers as $k => $v) {
                if (strcasecmp((string)$k, 'Authorization') === 0) {
                    $hdr = (string)$v;
                    break;
                }
            }
        }
    }
    if (preg_match('/^Bearer\s+(.+)$/i', $hdr, $m)) {
        return trim($m[1]);
    }
    return '';
}

function is_manager_user(string $emailLower, array $userData): bool {
    if ($emailLower === 'kumonchamps@gmail.com') return true;
    $roles = [];
    if (!empty($userData['positions']) && is_array($userData['positions'])) {
        $roles = $userData['positions'];
    } elseif (!empty($userData['position']) && is_string($userData['position'])) {
        $roles = [$userData['position']];
    }
    foreach ($roles as $r) {
        $norm = strtolower(trim((string)$r));
        if ($norm === 'manager' || $norm === 'master admin') {
            return true;
        }
    }
    return false;
}

// -----------------------------------------------------------------------------
// Route actions
// -----------------------------------------------------------------------------
$action = strtolower(trim((string)($_GET['action'] ?? '')));

// 1. Lightweight health check (no folder/file/student leakage)
if ($action === 'ping') {
    json_out([
        'ok'           => true,
        'service'      => 'kumon-audio-api',
        'version'      => '1.2.0',
        'audioReady'   => is_dir($AUDIO_ROOT) && is_readable($AUDIO_ROOT),
        'secretReady'  => strlen($STREAM_SECRET) >= 32,
        'curlReady'    => function_exists('curl_init'),
        'serverTime'   => gmdate('c'),
    ]);
}

if (strlen($STREAM_SECRET) < 32) {
    json_out(['ok' => false, 'error' => 'Server stream_secret not configured'], 500);
}

// 2. Student Catalog (verifies student record in Firebase RTDB)
if ($action === 'catalog') {
    $loginKey    = preg_replace('/[^a-f0-9]/', '', strtolower((string)($_GET['key'] ?? '')));
    $studentId   = preg_replace('/[^A-Za-z0-9_\-]/', '', (string)($_GET['sid'] ?? ''));
    $idToken     = get_bearer_token();
    $bypassCache = !empty($_GET['nocache']);

    if (strlen($loginKey) !== 64 || $studentId === '' || $idToken === '') {
        json_out(['ok' => false, 'error' => 'Missing credentials'], 401);
    }

    $fbUrl = $FIREBASE_DB_URL
        . '/publicAudioLogin/' . rawurlencode($loginKey)
        . '/students/' . rawurlencode($studentId)
        . '.json?auth=' . rawurlencode($idToken);

    $res = fetch_firebase_cached("stu_{$loginKey}_{$studentId}", $fbUrl, 45, $bypassCache);
    if (!$res['ok']) {
        json_out(['ok' => false, 'error' => 'Unauthorized or Firebase unreachable', 'code' => $res['status']], 403);
    }
    $student = $res['data'];
    if (!is_array($student) || empty($student['enabled'])) {
        json_out(['ok' => false, 'error' => 'Account disabled or not found'], 403);
    }

    $studentSubjects = $student['subjects'] ?? [];
    if (!is_array($studentSubjects)) $studentSubjects = [];

    $outSubjects = [];
    foreach ($studentSubjects as $subjName => $subjInfo) {
        if (!isset($SUBJECT_MAP[$subjName]) || !is_array($subjInfo)) continue;
        $assignedLevel = trim((string)($subjInfo['level'] ?? ''));
        if ($assignedLevel === '') continue;

        $map    = $SUBJECT_MAP[$subjName];
        $folder = find_child_dir($AUDIO_ROOT, $map['folder']);
        $unlocked = get_unlocked_levels($map['ladder'], $assignedLevel);

        $levelsOut = [];
        // Show highest (current assigned) level first so student sees their active level at the top
        foreach (array_reverse($unlocked) as $lvl) {
            $actualDir = $folder ? find_child_dir($AUDIO_ROOT . '/' . $folder, $lvl) : null;
            if ($actualDir !== null) {
                $scan = scan_level_folder($AUDIO_ROOT, $folder, $actualDir, $ALLOWED_EXTS, $STREAM_SECRET, $TICKET_TTL);
                $levelsOut[] = [
                    'level'      => $lvl,
                    'isAssigned' => strcasecmp($lvl, $assignedLevel) === 0,
                    'available'  => $scan['trackCount'] > 0,
                    'trackCount' => $scan['trackCount'],
                    'groups'     => $scan['groups'],
                ];
            } else {
                $levelsOut[] = [
                    'level'      => $lvl,
                    'isAssigned' => strcasecmp($lvl, $assignedLevel) === 0,
                    'available'  => false,
                    'trackCount' => 0,
                    'groups'     => [],
                ];
            }
        }

        $outSubjects[] = [
            'name'          => $subjName,
            'folder'        => $map['folder'],
            'assignedLevel' => $assignedLevel,
            'levels'        => $levelsOut,
        ];
    }

    json_out([
        'ok'         => true,
        'studentId'  => $studentId,
        'subjects'   => $outSubjects,
        'serverTime' => gmdate('c'),
    ]);
}

// 3. Admin Library Catalog (verifies non-anonymous, verified, active staff Firebase token)
if ($action === 'admin_catalog') {
    $idToken = get_bearer_token();
    if ($idToken === '') {
        json_out(['ok' => false, 'error' => 'Missing Authorization Bearer token'], 401);
    }

    // Cryptographically verify token with Firebase Identity Toolkit
    $acct = verify_firebase_id_token($idToken, $FIREBASE_API_KEY);
    if ($acct === null) {
        json_out(['ok' => false, 'error' => 'Invalid or expired Firebase token'], 401);
    }
    if (!empty($acct['disabled'])) {
        json_out(['ok' => false, 'error' => 'Account disabled'], 403);
    }

    $uid = preg_replace('/[^A-Za-z0-9_\-]/', '', (string)($acct['localId'] ?? ''));
    $verifiedEmail = strtolower(trim((string)($acct['email'] ?? '')));
    $providerInfo = $acct['providerUserInfo'] ?? [];
    // Reject anonymous accounts (they have no email and empty providerUserInfo)
    if ($uid === '' || ($verifiedEmail === '' && (!is_array($providerInfo) || count($providerInfo) === 0))) {
        json_out(['ok' => false, 'error' => 'Staff login required'], 403);
    }

    // Confirm staff user record in Firebase RTDB (strict fail-closed verification & disabled check)
    $verifyUrl = $FIREBASE_DB_URL . '/users/' . rawurlencode($uid) . '.json?auth=' . rawurlencode($idToken);
    $verifyRes = http_get_json($verifyUrl);
    if (!$verifyRes['ok'] || !is_array($verifyRes['data'])) {
        json_out(['ok' => false, 'error' => 'Staff authorization failed'], 403);
    }

    $userData   = $verifyRes['data'];
    $isMaster   = ($verifiedEmail === 'kumonchamps@gmail.com');
    $isVerified = (($userData['isVerified'] ?? false) === true);
    $isDisabled = (($userData['isDisabled'] ?? false) === true);

    if (!$isMaster && (!$isVerified || $isDisabled)) {
        json_out(['ok' => false, 'error' => 'Account not verified or disabled'], 403);
    }

    $isManager = is_manager_user($verifiedEmail, $userData);

    $folders = [];
    if (is_dir($AUDIO_ROOT)) {
        $topEntries = @scandir($AUDIO_ROOT) ?: [];
        natcasesort($topEntries);
        foreach ($topEntries as $folder) {
            if (is_hidden_entry($folder)) continue;
            $folderAbs = $AUDIO_ROOT . '/' . $folder;
            if (!is_dir($folderAbs)) continue;

            $adminOnly = is_admin_only_folder($folder);
            // Server-side enforcement: never expose AT-DT test audio folders or signed URLs to non-managers
            if ($adminOnly && !$isManager) continue;

            $levelEntries = @scandir($folderAbs) ?: [];
            natcasesort($levelEntries);
            $levels = [];
            $folderTracks = 0;

            // Direct files inside top folder (e.g. files dropped straight in AT-DT/)
            $rootFiles = list_audio_files($folderAbs, $folder, $ALLOWED_EXTS, $STREAM_SECRET, $TICKET_TTL);
            if (count($rootFiles) > 0) {
                $levels[] = [
                    'level'      => 'General',
                    'trackCount' => count($rootFiles),
                    'groups'     => [['name' => '', 'tracks' => $rootFiles]],
                ];
                $folderTracks += count($rootFiles);
            }

            foreach ($levelEntries as $lvl) {
                if (is_hidden_entry($lvl)) continue;
                if (!is_dir($folderAbs . '/' . $lvl)) continue;
                $scan = scan_level_folder($AUDIO_ROOT, $folder, $lvl, $ALLOWED_EXTS, $STREAM_SECRET, $TICKET_TTL);
                $levels[] = [
                    'level'      => $lvl,
                    'trackCount' => $scan['trackCount'],
                    'groups'     => $scan['groups'],
                ];
                $folderTracks += $scan['trackCount'];
            }
            $folders[] = [
                'folder'     => $folder,
                'adminOnly'  => $adminOnly,
                'levelCount' => count($levels),
                'trackCount' => $folderTracks,
                'levels'     => $levels,
            ];
        }
    }

    json_out([
        'ok'         => true,
        'isStaff'    => true,
        'isManager'  => $isManager,
        'folders'    => $folders,
        'serverTime' => gmdate('c'),
    ]);
}

// 4. Signed Audio Stream (RFC 7233 206 Partial Content for iOS Safari & Android Chrome)
if ($action === 'stream') {
    $f   = (string)($_GET['f'] ?? '');
    $exp = (int)($_GET['exp'] ?? 0);
    $sig = strtolower(trim((string)($_GET['sig'] ?? '')));

    if ($f === '' || $exp < time() || strlen($sig) !== 64) {
        http_response_code(403);
        echo 'Expired or invalid audio link';
        exit;
    }

    $expected = hash_hmac('sha256', $f . '|' . $exp, $STREAM_SECRET);
    if (!hash_equals($expected, $sig)) {
        http_response_code(403);
        echo 'Invalid signature';
        exit;
    }

    $relPath = b64url_decode($f);
    if ($relPath === false || $relPath === '' || str_contains($relPath, "\0") || str_contains($relPath, '..')) {
        http_response_code(400);
        echo 'Invalid path';
        exit;
    }

    $realRoot = realpath($AUDIO_ROOT);
    $realFile = realpath($AUDIO_ROOT . '/' . ltrim($relPath, '/'));
    if ($realRoot === false || $realFile === false || !str_starts_with($realFile, $realRoot . DIRECTORY_SEPARATOR) || !is_file($realFile)) {
        http_response_code(404);
        echo 'Audio file not found';
        exit;
    }

    $ext = strtolower(pathinfo($realFile, PATHINFO_EXTENSION));
    if (!in_array($ext, $ALLOWED_EXTS, true)) {
        http_response_code(403);
        echo 'Unsupported file type';
        exit;
    }

    $mimeMap = [
        'mp3' => 'audio/mpeg',
        'm4a' => 'audio/mp4',
        'aac' => 'audio/aac',
        'wav' => 'audio/wav',
        'ogg' => 'audio/ogg',
    ];
    $mime = $mimeMap[$ext] ?? 'application/octet-stream';
    $size = filesize($realFile);
    if ($size === false) {
        http_response_code(500);
        exit;
    }

    $start  = 0;
    $end    = $size - 1;
    $status = 200;

    if (!empty($_SERVER['HTTP_RANGE']) && preg_match('/bytes=(\d*)-(\d*)/i', $_SERVER['HTTP_RANGE'], $m)) {
        $reqStart = $m[1];
        $reqEnd   = $m[2];
        if ($reqStart === '' && $reqEnd !== '') {
            $suffix = (int)$reqEnd;
            $start  = max(0, $size - $suffix);
        } else {
            $start = (int)$reqStart;
            if ($reqEnd !== '') $end = min($end, (int)$reqEnd);
        }
        if ($start > $end || $start >= $size) {
            http_response_code(416);
            header("Content-Range: bytes */{$size}");
            exit;
        }
        $status = 206;
    }

    $length = $end - $start + 1;

    while (ob_get_level() > 0) {
        ob_end_clean();
    }

    http_response_code($status);
    header('Content-Type: ' . $mime);
    header('Accept-Ranges: bytes');
    header('Content-Length: ' . $length);
    header('Cache-Control: private, max-age=3600');
    header('Content-Disposition: inline; filename="' . rawurlencode(basename($realFile)) . '"');
    if ($status === 206) {
        header("Content-Range: bytes {$start}-{$end}/{$size}");
    }

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
        exit;
    }

    $fp = @fopen($realFile, 'rb');
    if (!$fp) {
        http_response_code(500);
        exit;
    }
    if ($start > 0) fseek($fp, $start);

    $remaining = $length;
    $chunkSize = 65536;
    while ($remaining > 0 && !feof($fp) && !connection_aborted()) {
        $read = ($remaining > $chunkSize) ? $chunkSize : $remaining;
        $buf  = fread($fp, $read);
        if ($buf === false) break;
        echo $buf;
        flush();
        $remaining -= strlen($buf);
    }
    fclose($fp);
    exit;
}

// Anything else → 403
http_response_code(403);
header('Content-Type: application/json; charset=utf-8');
echo json_encode(['ok' => false, 'error' => 'Forbidden']);
