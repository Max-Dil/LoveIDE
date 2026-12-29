'use strict';
// Разрешения Android: каталог для интерфейса, строки манифеста и модуль, который спрашивает игрока.
const fs = require('fs'), path = require('path');
const { ROOT, UserError } = require('./util');

const P = 'android.permission.';
/* id — имя для кода игры; names — строки манифеста; ask — о чём Android спрашивает игрока; settings — включается только в настройках телефона */
const GROUPS = [
  ['Сеть', [
    ['internet', 'Интернет', 'Игра по сети, таблицы рекордов, загрузки', ['INTERNET']],
    ['lan', 'Локальная сеть', 'Игра по домашнему Wi-Fi и поиск соседних устройств', ['INTERNET', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE']],
    ['bluetooth', 'Bluetooth', 'Поиск устройств и связь с ними. Обычным геймпадам не нужно', ['BLUETOOTH', 'BLUETOOTH_ADMIN', 'BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT', 'BLUETOOTH_ADVERTISE'], ['BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT', 'BLUETOOTH_ADVERTISE']],
    ['nearby', 'Устройства Wi-Fi рядом', 'Wi-Fi Direct и точка доступа, без роутера', ['ACCESS_WIFI_STATE', 'CHANGE_WIFI_STATE', 'NEARBY_WIFI_DEVICES'], ['NEARBY_WIFI_DEVICES']],
  ]],
  ['Файлы', [
    ['files', 'Все файлы', 'Вся память телефона. Свои сохранения игра пишет и без этого. В Google Play нужно отдельное одобрение', ['MANAGE_EXTERNAL_STORAGE', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE'], ['READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE'], true],
    ['photos', 'Фото', 'Читать картинки и снимки', ['READ_MEDIA_IMAGES', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE'], ['READ_MEDIA_IMAGES', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE']],
    ['videos', 'Видео', 'Читать видеозаписи', ['READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE'], ['READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_EXTERNAL_STORAGE']],
    ['music', 'Музыка', 'Читать музыку и другие записи', ['READ_MEDIA_AUDIO', 'READ_EXTERNAL_STORAGE'], ['READ_MEDIA_AUDIO', 'READ_EXTERNAL_STORAGE']],
  ]],
  ['Телефон', [
    ['vibrate', 'Вибрация', 'love.system.vibrate', ['VIBRATE']],
    ['microphone', 'Микрофон', 'Запись звука: love.audio.getRecordingDevices', ['RECORD_AUDIO'], ['RECORD_AUDIO']],
    ['camera', 'Камера', 'В самом LÖVE камеры нет, нужна своя библиотека', ['CAMERA'], ['CAMERA']],
    ['location', 'Местоположение', 'Игрок сам выберет, точное или примерное', ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION'], ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION']],
    ['notifications', 'Уведомления', 'Показывать уведомления игры', ['POST_NOTIFICATIONS'], ['POST_NOTIFICATIONS']],
    ['activity', 'Шаги и движение', 'Шагомер, ходьба и бег', ['ACTIVITY_RECOGNITION'], ['ACTIVITY_RECOGNITION']],
    ['contacts', 'Контакты', 'Читать контакты телефона', ['READ_CONTACTS'], ['READ_CONTACTS']],
    ['calendar', 'Календарь', 'Читать и добавлять события', ['READ_CALENDAR', 'WRITE_CALENDAR'], ['READ_CALENDAR', 'WRITE_CALENDAR']],
  ]],
].map(([title, items]) => ({ title, items: items.map(([id, label, note, names, ask = [], settings = false]) => ({ id, label, note, names: names.map(n => P + n), ask: ask.map(n => P + n), settings })) }));

const words = s => s.trim().split(/\s+/);
/* Полный список из исходников Android (core/res/AndroidManifest.xml). Нет только тех, что даются лишь системным программам. */
const ASK = words(`READ_CONTACTS WRITE_CONTACTS GET_ACCOUNTS READ_CALENDAR WRITE_CALENDAR SEND_SMS RECEIVE_SMS READ_SMS RECEIVE_WAP_PUSH RECEIVE_MMS READ_CELL_BROADCASTS
  READ_EXTERNAL_STORAGE WRITE_EXTERNAL_STORAGE READ_MEDIA_AUDIO READ_MEDIA_VIDEO READ_MEDIA_IMAGES READ_MEDIA_VISUAL_USER_SELECTED ACCESS_MEDIA_LOCATION
  ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION ACCESS_BACKGROUND_LOCATION READ_CALL_LOG WRITE_CALL_LOG PROCESS_OUTGOING_CALLS READ_PHONE_STATE READ_PHONE_NUMBERS CALL_PHONE
  com.android.voicemail.permission.ADD_VOICEMAIL USE_SIP ANSWER_PHONE_CALLS ACCEPT_HANDOVER RECORD_AUDIO ACTIVITY_RECOGNITION CAMERA BODY_SENSORS BODY_SENSORS_BACKGROUND
  POST_NOTIFICATIONS BLUETOOTH_SCAN BLUETOOTH_CONNECT BLUETOOTH_ADVERTISE UWB_RANGING NEARBY_WIFI_DEVICES RANGING ACCESS_LOCAL_NETWORK`);
const NORMAL = words(`INTERNET ACCESS_NETWORK_STATE CHANGE_NETWORK_STATE ACCESS_WIFI_STATE CHANGE_WIFI_STATE CHANGE_WIFI_MULTICAST_STATE BLUETOOTH BLUETOOTH_ADMIN NFC NFC_TRANSACTION_EVENT
  NFC_PREFERRED_PAYMENT_INFO VIBRATE WAKE_LOCK TRANSMIT_IR MODIFY_AUDIO_SETTINGS HIGH_SAMPLING_RATE_SENSORS USE_BIOMETRIC USE_FINGERPRINT FOREGROUND_SERVICE FOREGROUND_SERVICE_CAMERA
  FOREGROUND_SERVICE_CONNECTED_DEVICE FOREGROUND_SERVICE_DATA_SYNC FOREGROUND_SERVICE_LOCATION FOREGROUND_SERVICE_MEDIA_PLAYBACK FOREGROUND_SERVICE_MEDIA_PROCESSING
  FOREGROUND_SERVICE_MEDIA_PROJECTION FOREGROUND_SERVICE_MICROPHONE FOREGROUND_SERVICE_PHONE_CALL FOREGROUND_SERVICE_HEALTH FOREGROUND_SERVICE_REMOTE_MESSAGING FOREGROUND_SERVICE_FILE_MANAGEMENT
  FOREGROUND_SERVICE_SYSTEM_EXEMPTED FOREGROUND_SERVICE_SPECIAL_USE RUN_USER_INITIATED_JOBS RECEIVE_BOOT_COMPLETED USE_EXACT_ALARM USE_FULL_SCREEN_INTENT ACCESS_NOTIFICATION_POLICY
  QUERY_ALL_PACKAGES REQUEST_DELETE_PACKAGES UPDATE_PACKAGES_WITHOUT_USER_ACTION ENFORCE_UPDATE_OWNERSHIP READ_INSTALL_SESSIONS GET_PACKAGE_SIZE REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
  KILL_BACKGROUND_PROCESSES REORDER_TASKS GET_TASKS RESTART_PACKAGES PERSISTENT_ACTIVITY BROADCAST_STICKY DISABLE_KEYGUARD REQUEST_PASSWORD_COMPLEXITY HIDE_OVERLAY_WINDOWS
  DETECT_SCREEN_CAPTURE DETECT_SCREEN_RECORDING SET_WALLPAPER SET_WALLPAPER_HINTS EXPAND_STATUS_BAR READ_SYNC_SETTINGS WRITE_SYNC_SETTINGS READ_SYNC_STATS ACCESS_LOCATION_EXTRA_COMMANDS
  READ_BASIC_PHONE_STATE MANAGE_OWN_CALLS CALL_COMPANION_APP ACCESS_HIDDEN_PROFILES QUERY_ADVANCED_PROTECTION_MODE READ_NEARBY_STREAMING_POLICY TV_IMPLICIT_ENTER_PIP
  APPLY_PICTURE_PROFILE READ_COLOR_ZONES REQUEST_COMPANION_RUN_IN_BACKGROUND REQUEST_COMPANION_START_FOREGROUND_SERVICES_FROM_BACKGROUND REQUEST_COMPANION_USE_DATA_IN_BACKGROUND
  REQUEST_COMPANION_PROFILE_WATCH REQUEST_COMPANION_PROFILE_GLASSES REQUEST_OBSERVE_COMPANION_DEVICE_PRESENCE DELIVER_COMPANION_MESSAGES CREDENTIAL_MANAGER_SET_ALLOWED_PROVIDERS
  CREDENTIAL_MANAGER_SET_ORIGIN CREDENTIAL_MANAGER_QUERY_CANDIDATE_CREDENTIALS com.android.alarm.permission.SET_ALARM com.android.launcher.permission.INSTALL_SHORTCUT
  com.android.launcher.permission.UNINSTALL_SHORTCUT com.android.vending.BILLING com.google.android.gms.permission.AD_ID`);
const SPECIAL = words(`MANAGE_EXTERNAL_STORAGE MANAGE_MEDIA SYSTEM_ALERT_WINDOW WRITE_SETTINGS SCHEDULE_EXACT_ALARM REQUEST_INSTALL_PACKAGES PACKAGE_USAGE_STATS TURN_SCREEN_ON
  MANAGE_ONGOING_CALLS INTERACT_ACROSS_PROFILES MEDIA_ROUTING_CONTROL`);
const full = n => n.includes('.') ? n : P + n;
const ALL = [...ASK.map(n => [full(n), 'ask']), ...NORMAL.map(n => [full(n), 'normal']), ...SPECIAL.map(n => [full(n), 'special'])].map(([name, kind]) => ({ name, kind }));
const KIND = Object.fromEntries(ALL.map(p => [p.name, p.kind]));
/* фоновые нельзя просить вместе с обычными: Android отклонит весь запрос. С домашней сетью игра для Android 16 работает и так */
const NOT_AT_START = new Set(['ACCESS_BACKGROUND_LOCATION', 'BODY_SENSORS_BACKGROUND', 'ACCESS_LOCAL_NETWORK'].map(full));

const DEFAULT = ['INTERNET', 'VIBRATE', 'BLUETOOTH'].map(full);     // то, что LÖVE просит сам
/** Список из настроек проекта; у старых проектов был только переключатель микрофона. */
const fromConfig = c => Array.isArray(c.androidPermissions) ? c.androidPermissions : [...DEFAULT, ...(c.permissions || []).includes('mic') ? [full('RECORD_AUDIO')] : []];
function check(list) {
  for (const n of list) if (typeof n !== 'string' || !/^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(n)) throw new UserError(`Разрешение Android «${n}» записано неверно. Пример: android.permission.CAMERA`);
}

/** Переписать разрешения в манифесте. */
function manifest(s, list) {
  const has = n => list.includes(full(n)), geo = has('ACCESS_FINE_LOCATION') || has('ACCESS_COARSE_LOCATION');
  const extra = n => n === full('READ_EXTERNAL_STORAGE') ? ' android:maxSdkVersion="32"' : n === full('WRITE_EXTERNAL_STORAGE') ? ' android:maxSdkVersion="29"'
    : !geo && [full('BLUETOOTH_SCAN'), full('NEARBY_WIFI_DEVICES')].includes(n) ? ' android:usesPermissionFlags="neverForLocation"' : '';
  s = s.replace(/\s*<uses-permission [^>]*android:name="(?![^"]*DYNAMIC_RECEIVER)[^"]*"[^>]*\/>/g, '');
  const at = s.indexOf('<uses-feature ');
  if (at < 0) throw new UserError('Манифест LÖVE для Android изменился, LoveIDE нужно обновить');
  // без этого Google Play спрятал бы игру от устройств без камеры, GPS и прочего
  const parts = [[has('CAMERA'), 'camera', 'camera.autofocus'], [has('RECORD_AUDIO'), 'microphone'], [geo, 'location', 'location.gps', 'location.network'],
    [list.some(n => /WIFI/.test(n)), 'wifi'], [list.some(n => /SMS|CALL|PHONE/.test(n)), 'telephony'], [has('NFC'), 'nfc'], [has('TRANSMIT_IR'), 'consumerir']];
  const add = [...new Set(list)].map(n => `<uses-permission android:name="${n}"${extra(n)}/>`)
    .concat(parts.flatMap(([on, ...f]) => on ? f.map(x => `<uses-feature android:name="android.hardware.${x}" android:required="false"/>`) : []));
  s = s.slice(0, at) + add.map(l => l + '\n    ').join('') + s.slice(at);
  if (has('READ_EXTERNAL_STORAGE') || has('WRITE_EXTERNAL_STORAGE')) s = s.replace('<application ', '<application android:requestLegacyExternalStorage="true" ');
  return s;
}

/** Файлы игры для .apk: рядом кладётся модуль запросов, а main.lua его подключает (номера строк не сдвигаются). */
function gameFiles(files, c) {
  const list = fromConfig(c), on = GROUPS.flatMap(g => g.items).filter(i => i.names.every(n => list.includes(n)));
  const covered = new Set(on.flatMap(i => i.names));
  const ask = [...on.filter(i => i.ask.length).map(i => i.id), ...list.filter(n => KIND[n] === 'ask' && !covered.has(n) && !NOT_AT_START.has(n))];
  const lan = on.some(i => i.id === 'lan');
  if (!lan && !list.some(n => KIND[n] !== 'normal')) return files;
  const lua = l => `{${l.map(x => JSON.stringify(x)).join(',')}}`;
  const head = `local C={start=${lua(c.androidAsk === 'code' ? [] : ask)},lan=${lan},groups={${GROUPS.flatMap(g => g.items).map(i => `${i.id}={settings=${i.settings},${lua(i.ask).slice(1)}`).join(',')}}} `;
  const module = Buffer.concat([Buffer.from(head), fs.readFileSync(path.join(ROOT, 'assets/android.lua'))]);
  const out = files.filter(f => f.name !== 'loveide_android.lua'), i = out.findIndex(f => f.name === 'main.lua');
  let src = out[i].data;
  if (src[0] === 0x1b) { out.push({ ...out[i], name: 'loveide_main.lua' }); src = Buffer.from('require("loveide_main")\n'); }      // уже скомпилирован
  if (src.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) src = src.subarray(3);
  out[i] = { ...out[i], data: Buffer.concat([Buffer.from('require("loveide_android"); '), src]) };
  return [...out, { name: 'loveide_android.lua', data: module }];
}

module.exports = { catalog: { groups: GROUPS, all: ALL }, fromConfig, check, manifest, gameFiles };
