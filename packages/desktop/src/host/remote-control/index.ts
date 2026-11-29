export {
  startRemoteControlRelay,
  type RemoteControlLogger,
  type RemoteControlRelayHandle,
} from "./relayClient.js";
export {
  REMOTE_CONTROL_PROTOCOL_VERSION,
  createRemoteControlHandler,
  type RemoteControlDeviceInfo,
  type RemoteControlHost,
  type RemoteControlMessage,
  type RemoteControlSessionSnapshot,
  type RemoteControlSessionSummary,
} from "./protocol.js";
