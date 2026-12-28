const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseWifiInterfaces,
  parseWifiNetworks,
  parseWifiProfiles,
  buildWlanProfileXml,
  createWifiService,
} = require('../lib/wifi-service');

test('parseWifiInterfaces parses Spanish and English netsh wlan show interfaces output', () => {
  const esOutput = `
Hay 1 interfaz en el sistema:

    Nombre                 : Wi-Fi
    Descripción            : Intel(R) Wi-Fi 6 AX201 160MHz
    Estado                 : conectado
    SSID                   : Oficina_5G
    BSSID                  : aa:bb:cc:dd:ee:ff
    Tipo de radio          : 802.11ax
    Señal                  : 88%
`;
  const parsedEs = parseWifiInterfaces(esOutput);
  assert.equal(parsedEs.available, true);
  assert.equal(parsedEs.connected, true);
  assert.equal(parsedEs.interfaceName, 'Wi-Fi');
  assert.equal(parsedEs.ssid, 'Oficina_5G');
  assert.equal(parsedEs.signalPct, 88);

  const enOutput = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    State                  : disconnected
`;
  const parsedEn = parseWifiInterfaces(enOutput);
  assert.equal(parsedEn.available, true);
  assert.equal(parsedEn.connected, false);
  assert.equal(parsedEn.ssid, '');
});

test('parseWifiNetworks and parseWifiProfiles extract deduplicated sorted networks', () => {
  const netOutput = `
Nombre de interfaz : Wi-Fi
Hay 3 redes actualmente visibles.

SSID 1 : CafeFree
    Tipo de red             : Infraestructura
    Autenticación           : Abierta
    Cifrado                 : Ninguno
    BSSID 1                 : 11:22:33:44:55:66
         Señal              : 45%

SSID 2 : Oficina_5G
    Tipo de red             : Infraestructura
    Autenticación           : WPA2-Personal
    Cifrado                 : CCMP
    BSSID 1                 : aa:bb:cc:dd:ee:01
         Señal              : 62%
    BSSID 2                 : aa:bb:cc:dd:ee:02
         Señal              : 91%
`;
  const profOutput = `
Perfiles en la interfaz Wi-Fi:

Perfiles de directiva de grupo (sólo lectura)
    <Ninguno>

Perfiles de usuario
    Perfil de todos los usuarios     : Oficina_5G
    All User Profile                 : Casa_WiFi
`;

  const profiles = parseWifiProfiles(profOutput);
  assert.ok(profiles.has('Oficina_5G'));
  assert.ok(profiles.has('Casa_WiFi'));

  const networks = parseWifiNetworks(netOutput, profiles, 'Oficina_5G');
  assert.equal(networks.length, 2);
  assert.equal(networks[0].ssid, 'Oficina_5G');
  assert.equal(networks[0].signalPct, 91);
  assert.equal(networks[0].connected, true);
  assert.equal(networks[0].saved, true);
  assert.equal(networks[0].secured, true);

  assert.equal(networks[1].ssid, 'CafeFree');
  assert.equal(networks[1].signalPct, 45);
  assert.equal(networks[1].connected, false);
  assert.equal(networks[1].saved, false);
  assert.equal(networks[1].secured, false);
});

test('buildWlanProfileXml escapes XML characters safely', () => {
  const xml = buildWlanProfileXml('My<Net>&1', 'p@ss&<123>', false);
  assert.match(xml, /<name>My&lt;Net&gt;&amp;1<\/name>/);
  assert.match(xml, /<keyMaterial>p@ss&amp;&lt;123&gt;<\/keyMaterial>/);
  assert.match(xml, /<authentication>WPA2PSK<\/authentication>/);

  const openXml = buildWlanProfileXml('OpenNet', '', true);
  assert.match(openXml, /<authentication>open<\/authentication>/);
});

test('createWifiService connects saved profile directly and disconnects cleanly', async () => {
  const calls = [];
  const svc = createWifiService({
    runNetsh: async (args) => {
      calls.push(args);
      if (args[1] === 'show' && args[2] === 'interfaces') {
        return 'Estado : conectado\nSSID : Oficina_5G\nSeñal : 85%\n';
      }
      if (args[1] === 'show' && args[2] === 'profiles') {
        return 'Perfil de todos los usuarios : Oficina_5G\n';
      }
      return 'OK';
    },
  });

  const status = await svc.getWifiStatus();
  assert.equal(status.connected, true);
  assert.equal(status.ssid, 'Oficina_5G');

  const conn = await svc.connectWifi({ ssid: 'Oficina_5G' });
  assert.equal(conn.ok, true);
  assert.deepEqual(calls[calls.length - 2], ['wlan', 'connect', 'name=Oficina_5G']);

  const disc = await svc.disconnectWifi();
  assert.equal(disc.ok, true);
  assert.deepEqual(calls[calls.length - 2], ['wlan', 'disconnect']);
});
