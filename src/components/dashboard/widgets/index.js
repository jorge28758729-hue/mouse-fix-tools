import React from 'react';
import WeatherWidget from './WeatherWidget';
import ClockWidgetCard from './ClockWidgetCard';
import SystemWidget from './SystemWidget';
import ZabbixWidget from './ZabbixWidget';
import OttWidget from './OttWidget';
import WilreaderWidget from './WilreaderWidget';
import PingWidget from './PingWidget';
import GmailWidget from './GmailWidget';
import TendederoWidget from './TendederoWidget';
import BolsaWidget from './BolsaWidget';
import WifiWidget from './WifiWidget';
import RemoteWidget from './RemoteWidget';

const WIDGET_COMPONENTS = {
  weather: WeatherWidget,
  clock: ClockWidgetCard,
  system: SystemWidget,
  zabbix: ZabbixWidget,
  ott: OttWidget,
  wilreader: WilreaderWidget,
  ping: PingWidget,
  gmail: GmailWidget,
  tendedero: TendederoWidget,
  bolsa: BolsaWidget,
  wifi: WifiWidget,
  remote: RemoteWidget,
};

export function renderWidgetContent(widget, { isFullscreen = false, onUpdateConfig } = {}) {
  const Component = WIDGET_COMPONENTS[widget?.type];
  if (!Component) {
    return React.createElement(
      'div',
      { className: 'flex h-full items-center justify-center text-xs text-white/40' },
      `Widget desconocido: ${widget?.type || 'N/A'}`
    );
  }
  return React.createElement(Component, { widget, isFullscreen, onUpdateConfig });
}
