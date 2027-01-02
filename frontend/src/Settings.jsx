import { forwardRef } from "react";
import { useEffect, useRef, useState } from "react";
import {
  X,
  ArrowCounterClockwise,
  IconBase,
  ShieldCheck,
  Sliders,
  Cpu,
  Lightning,
  Keyboard,
  Info,
  BookBookmark,
  ClockCounterClockwise,
  Trash,
  TrashSimple,
  MagnifyingGlass,
  Plus,
  Copy,
  Check,
  FloppyDisk,
  LockSimple,
  LockSimpleOpen,
  FileText,
  Robot,
  PaperPlaneTilt,
  DiscordLogo,
  Palette,
  CaretDown,
  ArrowSquareOut,
  CircleNotch,
  HardDrives,
  ArrowRight,
  Warning,
  PuzzlePiece,
} from "@phosphor-icons/react";
import {
  MAX_HISTORY_ITEMS,
  MAX_LOCKED_HISTORY_ITEMS,
  MIN_UNLOCKED_HISTORY_ITEMS,
} from "./historyLimits.js";
import Toggle from "./Toggle.jsx";
import LanguageDropdown from "./LanguageDropdown.jsx";
import ModelManager from "./ModelManager.jsx";
import HardwareTab from "./HardwareTab.jsx";
import CustomToolsSettings, {
  BuiltinPromptEditor,
} from "./CustomToolsSettings.jsx";
import {
  CONTINUE_IDLE_DEFAULT_SECONDS,
  CONTINUE_IDLE_MAX_SECONDS,
  CONTINUE_IDLE_MIN_SECONDS,
  CONTINUE_TEMPERATURE_DEFAULT,
  CONTINUE_TEMPERATURE_PRESETS,
  CONTINUE_TEMPERATURES,
} from "./useContinue.js";
import { CONTINUE_TOOL_NAME } from "./prompts.js";
import { TYPOGRAPHY_PRESETS } from "./typographyPresets.js";
import { PAPER_TEXTURES } from "./paperTextures.js";
import { READING_MODES } from "./readingMode.js";
import { EDITOR_WIDTHS } from "./editorWidths.js";
import {
  UI_INTERFACE_SIZE_STOPS,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_DEFAULT_MODE,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_MODE_AUTO,
  UI_ZOOM_MODE_MANUAL,
  UI_ZOOM_STEP,
  getUiZoomState,
  normalizeUiZoom,
  resetUiZoomToDefaults,
  setUiZoom,
  setUiZoomMode,
  subscribeUiZoom,
} from "./uiZoom.js";
import {
  createExtensionPairingCode,
  getExtensionPairingStatus,
  openExternalUrl,
  revokeExtensionPairing,
  setAiPreference,
} from "./api.js";
import {
  SHORTCUT_DEFINITIONS,
  formatShortcutTokens,
  shortcutFromKeyboardEvent,
  isModifierKey,
  findShortcutConflict,
  validateShortcutForDefinition,
  getDefaultShortcutBindings,
  shortcutBindingsAreDefault,
  shortcutsEqual,
} from "./shortcuts.js";

const githubWeights = new Map([
  [
    "thin",
    <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />,
  ],
  [
    "light",
    <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />,
  ],
  [
    "regular",
    <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />,
  ],
  [
    "bold",
    <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />,
  ],
  [
    "fill",
    <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />,
  ],
  [
    "duotone",
    <>
      <path
        d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z"
        opacity="0.2"
      />
      <path d="M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z" />
    </>,
  ],
]);

const GithubLogo = forwardRef((props, ref) => (
  <IconBase ref={ref} {...props} weights={githubWeights} />
));

GithubLogo.displayName = "GithubLogo";

const LexiconLogo = ({ size = 16, ...props }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 2048 2048"
    width={size}
    height={size}
    {...props}
  >
    <path
      fill="currentColor"
      d="M 1023.74 669.098 C 1031.09 661.841 1040.31 654.74 1047.12 647.482 C 1089.89 601.874 1139.65 568.328 1191.13 533.777 C 1249.71 494.455 1306.5 466.161 1372.79 441.684 C 1433.76 419.172 1495.02 397.389 1559.63 388.509 C 1572.71 386.624 1588.52 396.366 1590.48 409.596 C 1592.9 425.934 1591.98 444.594 1591.96 461.253 L 1592.06 547.106 C 1624.04 540.147 1671.05 531.994 1703.94 530.039 C 1709.51 530.318 1716.17 532.27 1720.69 535.379 C 1734.27 544.731 1731.98 563.83 1732.04 578.125 L 1732.17 626.87 L 1732.17 805.051 L 1732.2 1300.34 C 1731.93 1339.13 1732.32 1378.03 1731.98 1416.82 C 1731.59 1423.97 1731.92 1437.15 1727.13 1442.98 C 1712.92 1460.28 1671.9 1460.05 1650.75 1463.42 C 1640.67 1464.29 1626.19 1466.94 1615.94 1468.51 C 1596.21 1471.39 1576.51 1474.48 1556.85 1477.77 C 1392.9 1505.8 1207.04 1550.46 1064.75 1639.96 C 1016.68 1670.19 1023.49 1657.52 976.235 1629.91 C 929.066 1602.35 877.882 1581.67 826.593 1563.7 C 722.165 1527.35 614.95 1499.57 506.012 1480.63 C 455.146 1471.75 403.625 1465.35 352.525 1457.82 C 325.434 1453.83 315.961 1446.14 315.795 1417.83 C 315.656 1394.07 315.941 1370.1 315.814 1346.35 C 315.146 1285.67 314.934 1225 315.179 1164.32 L 315.733 743.155 L 315.861 606.454 C 315.874 589.774 314.445 566.87 316.754 550.855 C 320.539 524.604 353.05 530.014 369.844 532.657 C 398.701 537.198 428.005 540.995 455.943 548.25 C 456.948 539.639 456.496 530.235 456.295 521.526 C 455.723 496.68 456.647 471.967 456.926 447.135 C 457.195 423.248 450.507 393.033 482.821 388.385 C 496.995 388.453 510.45 391.476 524.179 394.935 C 627.701 421.022 732.793 457.314 824.447 512.766 C 872.827 543.041 921.65 574.428 964.698 612.115 C 984.635 629.569 1004.91 650.379 1023.74 669.098 z M 512.585 1259.85 C 546.184 1270.94 581.27 1277.6 614.873 1288.09 C 757.856 1332.74 905.346 1400.93 1002.36 1518.95 C 1009.16 1527.23 1017.44 1540.59 1024.92 1547.53 C 1127.19 1393 1359.81 1300.2 1533.96 1259.94 C 1535.14 1153.13 1535.46 1046.32 1534.92 939.5 C 1534.93 885.905 1536.9 458.691 1533.56 451.972 C 1525.51 451.374 1492.77 461.689 1482.37 464.401 C 1354.97 497.343 1236.61 558.517 1136.05 643.394 C 1106.77 668.578 1078.8 694.584 1054.22 724.434 C 1052.31 735.385 1052.85 749.509 1052.89 760.761 L 1053.17 812.992 C 1053.54 840.067 1053.75 867.144 1053.79 894.222 C 1053.64 941.001 1053.67 989.171 1052.59 1035.9 C 1052.46 1041.49 1046.85 1048.92 1042.32 1052.19 C 1035.86 1056.85 1027.79 1058.69 1019.95 1057.3 C 989.646 1052.01 995.811 1019.58 995.952 996.78 L 995.871 937.814 L 995.85 726.683 C 981.34 708.944 968.993 698.249 953.343 682.373 C 853.625 581.205 730.493 514.091 595.224 473.274 C 572.477 466.41 536.172 455.419 512.9 450.889 L 512.213 1005.18 L 512.202 1166.56 C 512.374 1193.8 514.503 1234.2 512.585 1259.85 z M 1670.59 590.445 C 1644.09 593.668 1618.52 598.052 1591.83 600.608 L 1591.87 1069.04 L 1591.9 1216.89 C 1591.92 1241.1 1592.12 1265.32 1591.67 1289.54 C 1591.33 1307.9 1569.62 1309.66 1555.89 1313.37 C 1531.64 1319.92 1506.61 1323.93 1482.37 1330.58 C 1359.37 1364.01 1228.86 1426.17 1132.57 1510.05 C 1123.3 1518.13 1093.32 1544.3 1091.08 1552.98 L 1092.15 1554.19 C 1095.51 1553.72 1095.96 1553.36 1099.02 1552.07 C 1124.07 1542.63 1149 1529.84 1175.23 1520.28 C 1269.01 1487.14 1365.09 1460.89 1462.69 1441.74 C 1508.87 1432.11 1555.28 1423.64 1601.88 1416.34 C 1623.66 1412.72 1655.4 1409.7 1675.57 1403.6 C 1676.49 1355.79 1675.96 1305.95 1675.93 1257.94 L 1675.51 988.448 L 1675.31 777 C 1675.56 717.886 1675.82 658.723 1675.87 599.599 C 1675.87 595.85 1676.22 592.386 1674.02 590.029 L 1670.59 590.445 z M 456.151 601.472 C 429.132 597.553 398.991 592.703 372.078 589.782 L 372.054 1404.3 C 404.037 1410.81 436.313 1414.22 468.36 1420.25 C 490.499 1424.42 512.856 1427.61 534.983 1431.78 C 643.35 1451.63 750.13 1479.33 854.482 1514.67 C 877.517 1522.52 900.251 1531.23 922.636 1540.78 C 930.032 1543.89 951.863 1555.72 958.457 1553.53 C 948.735 1538 927.302 1519.77 913.085 1507.62 C 852.275 1455.63 780.187 1414.71 707.504 1381.87 C 691.862 1374.8 675.057 1367 659.158 1361 C 618.545 1345.71 576.888 1333.36 534.507 1324.03 C 512.323 1318.95 488.867 1315.07 467.553 1307.09 C 459.228 1303.97 457.555 1293.07 457.159 1285.64 C 454.181 1229.71 457.314 1173.34 456.939 1117.48 L 456.178 722.359 L 456.244 642.793 C 456.291 629.555 457.428 614.263 456.151 601.472 z"
    />
    <path
      fill="#6FCCFD"
      d="M 766.72 1041.49 C 779.047 1040.65 793.203 1042.34 805.565 1043.82 C 864.76 1050.95 898.82 1070.57 947.115 1102 C 995.626 1133.58 1041.65 1140.86 1095.75 1118.34 C 1115.83 1109.99 1134.78 1099.13 1154.82 1090.79 C 1174.24 1082.71 1195.5 1076.73 1216.09 1072.43 C 1251.32 1065.07 1354.94 1055.99 1383.15 1075.44 C 1391.16 1080.96 1395.92 1089.45 1397.34 1098.99 C 1398.79 1108.67 1396.84 1118.7 1390.84 1126.56 C 1375.83 1146.22 1330.71 1137.94 1308.5 1138.1 C 1291.72 1138.21 1274.49 1139.22 1257.89 1141.68 C 1230.05 1144.82 1189.8 1155.66 1163.98 1167.34 C 1118.44 1187.96 1086.28 1205.75 1033.81 1205.14 C 978.492 1204.49 938.433 1182.06 893.754 1152.48 C 856.883 1128.07 816.484 1112.3 771.496 1114.86 C 753.936 1116.22 728.411 1119.06 712.005 1126.43 C 683.116 1139.4 646.734 1147.19 640.21 1104.49 C 639.016 1096.68 643.766 1078.48 650.802 1073.08 C 681.908 1049.2 728.585 1042.63 766.72 1041.49 z"
    />
  </svg>
);

LexiconLogo.displayName = "LexiconLogo";

const GITHUB_URL = "https://github.com/AashishH15/Lexicon";
const RELEASES_URL = `${GITHUB_URL}/releases`;
const ISSUES_CHOOSE_URL = `${GITHUB_URL}/issues/new/choose`;
const DISCORD_URL = "https://discord.gg/nDCedWH3SV";
const EXTENSION_STORES = [
  {
    label: "Chrome Web Store",
    url: "https://chromewebstore.google.com/detail/lexicon/mpobgieneiepladgdcdmjneggffjaoai",
  },
  {
    label: "Firefox Add-ons",
    url: "https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/",
  },
];
const RELEASE_PATH_RE = /^\/aashishh15\/lexicon\/releases(?:\/.*)?$/;
const UNSAFE_RELEASE_URL_CHARS_RE = /[\u0000-\u001f\u007f\\]/;
const ENCODED_RELEASE_PATH_TRICK_RE = /%(?:2e|2f|5c)/i;
const SAFE_RELEASE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

export function safeReleaseUrl(rawUrl, tagName) {
  if (
    typeof rawUrl === "string" &&
    rawUrl.length > 0 &&
    rawUrl === rawUrl.trim() &&
    !UNSAFE_RELEASE_URL_CHARS_RE.test(rawUrl)
  ) {
    try {
      const parsed = new URL(rawUrl);
      // Inspect the raw path before URL parsing normalizes dot segments or %2e.
      const rawPathMatch = rawUrl.match(/^https:\/\/[^/?#]+(\/[^?#]*)/i);
      const rawPath = rawPathMatch?.[1] || "";
      const hasDotSegment = rawPath
        .split("/")
        .some((segment) => segment === "." || segment === "..");
      if (
        rawPathMatch &&
        parsed.protocol === "https:" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.port === "" &&
        parsed.hostname === "github.com" &&
        !ENCODED_RELEASE_PATH_TRICK_RE.test(rawPath) &&
        !hasDotSegment &&
        RELEASE_PATH_RE.test(parsed.pathname.toLowerCase())
      ) {
        return parsed.href;
      }
    } catch {
      // Fall through to the validated tag URL or releases index.
    }
  }

  if (
    typeof tagName === "string" &&
    tagName.length > 0 &&
    tagName === tagName.trim() &&
    !tagName.includes("..") &&
    SAFE_RELEASE_TAG_RE.test(tagName)
  ) {
    return `${RELEASES_URL}/tag/${encodeURIComponent(tagName)}`;
  }

  return RELEASES_URL;
}

import { LANGUAGES } from "./languages.js";
export { LANGUAGES };

export const FONT_SIZES = [14, 16, 18];

export const LINE_SPACINGS = [
  { value: 1.6, label: "Standard" },
  { value: 1.8, label: "Comfortable" },
];

const INTERFACE_ZOOM_PAGE_STEP = UI_ZOOM_STEP * 5;

export const SETTINGS_DEFAULTS = {
  language: "en-US",
  fontSize: 16,
  focusMode: false,
  lineSpacing: 1.6,
  editorWidth: "standard",
  proseScanEnabled: false,
  betaOptIn: false,
  docxAuthor: "",
  typographyPreset: "current",
  paperTexture: "plain-white",
  readingMode: "off",
};

const TABS = [
  { id: "general", label: "General", icon: Sliders },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "ai", label: "Lex's Engine", icon: Cpu },
  { id: "dictionary", label: "Your Dictionary", icon: BookBookmark },
  { id: "history", label: "History & Drafts", icon: ClockCounterClockwise },
  { id: "actions", label: "Custom Actions", icon: Lightning },
  { id: "continue", label: "Continue", icon: ArrowRight },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
  { id: "browser-extensions", label: "Browser Extensions", icon: PuzzlePiece },
  { id: "about", label: "About & Feedback", icon: Info },
  { id: "hardware", label: "Hardware", icon: HardDrives },
];

const CONTINUE_LENGTH_OPTIONS = [
  { value: "auto", label: "Auto" },
  { value: "sentence", label: "Sentence" },
  { value: "paragraph", label: "Paragraph" },
];

const SEARCH_INDEX = [
  {
    label: "Hardware & GPU",
    tab: "hardware",
    settingKey: "hardware-section",
    keywords: ["hardware", "gpu", "cpu", "vram", "ram", "cuda", "graphics", "offload", "processor", "tier"],
  },
  {
    label: "Font Size",
    tab: "appearance",
    settingKey: "font-size",
    keywords: ["font", "font size", "text size", "size"],
  },
  {
    label: "Interface Size",
    tab: "appearance",
    settingKey: "interface-size",
    keywords: [
      "interface",
      "interface size",
      "ui",
      "zoom",
      "scale",
      "size",
      "slider",
      "auto",
      "fit",
      "fit to window",
    ],
  },
  {
    label: "Focus Mode",
    tab: "general",
    settingKey: "focus-mode",
    keywords: ["focus", "focus mode", "distraction"],
  },
  {
    label: "Language & Grammar",
    tab: "general",
    settingKey: "language",
    keywords: ["language", "grammar", "spelling", "english"],
  },
  {
    label: "Line Spacing",
    tab: "appearance",
    settingKey: "line-spacing",
    keywords: ["line spacing", "spacing", "comfortable"],
  },
  {
    label: "Editor Width",
    tab: "appearance",
    settingKey: "editor-width",
    keywords: [
      "editor width",
      "page width",
      "line length",
      "width",
      "narrow",
      "standard",
      "wide",
      "full",
      "measure",
    ],
  },
  {
    label: "Prose Scan",
    tab: "general",
    settingKey: "prose-scan",
    keywords: ["prose", "scan", "proofread"],
  },
  {
    label: "Reset Defaults",
    tab: "general",
    settingKey: "reset-defaults",
    keywords: ["reset", "defaults", "restore"],
  },
  {
    label: "Your Dictionary",
    tab: "dictionary",
    settingKey: "dictionary-section",
    keywords: ["dictionary", "word", "words", "vocabulary", "spell check"],
  },
  {
    label: "History & Drafts",
    tab: "history",
    settingKey: "history-section",
    keywords: [
      "history",
      "draft",
      "drafts",
      "auto-save",
      "save",
      "transform",
      "versions",
    ],
  },
  {
    label: "Lex's Engine",
    tab: "ai",
    settingKey: "lex-engine-section",
    keywords: [
      "ai",
      "model",
      "engine",
      "ollama",
      "local",
      "download",
      "inference",
      "bundled",
      "lexicon model",
    ],
  },
  {
    label: "Custom Actions",
    tab: "actions",
    settingKey: "custom-actions-section",
    keywords: ["custom", "action", "actions", "tool", "prompt", "rewrite"],
  },
  {
    label: "Continue",
    tab: "continue",
    settingKey: "continue-section",
    keywords: [
      "continue",
      "ghost",
      "writing",
      "length",
      "auto",
      "sentence",
      "paragraph",
      "tone",
      "temperature",
      "precise",
      "balanced",
      "bold",
      "creativity",
    ],
  },
  {
    label: "Beta Releases",
    tab: "about",
    settingKey: "beta-releases",
    keywords: [
      "beta",
      "beta releases",
      "prerelease",
      "pre-release",
      "early access",
      "update channel",
      "channel",
    ],
  },
  {
    label: "Send Feedback",
    tab: "about",
    settingKey: "feedback-link",
    keywords: [
      "feedback",
      "send feedback",
      "report",
      "issue",
      "bug",
      "contact",
      "form",
      "tally",
    ],
  },
  {
    label: "About & Feedback",
    tab: "about",
    settingKey: "about-section",
    keywords: [
      "about",
      "update",
      "version",
      "github",
      "website",
      "links",
      "privacy",
    ],
  },
  {
    label: "Browser Extensions",
    tab: "browser-extensions",
    settingKey: "browser-extensions",
    keywords: [
      "browser",
      "extension",
      "extensions",
      "chrome",
      "firefox",
      "web",
      "pair",
      "pairing",
    ],
  },
  {
    label: "Typography Preset",
    tab: "appearance",
    settingKey: "typography-preset",
    keywords: [
      "typography",
      "preset",
      "font",
      "fonts",
      "serif",
      "sans",
      "monospace",
      "editorial",
      "modern",
      "typeface",
    ],
  },
  {
    label: "Paper Texture",
    tab: "appearance",
    settingKey: "paper-texture",
    keywords: [
      "paper",
      "texture",
      "background",
      "page",
      "cream",
      "linen",
      "newsprint",
      "dark",
      "surround",
      "grain",
    ],
  },
  {
    label: "Reading Mode",
    tab: "appearance",
    settingKey: "reading-mode",
    keywords: [
      "reading",
      "mode",
      "bionic",
      "dyslexic",
      "open dyslexic",
      "accessibility",
      "emphasis",
    ],
  },
  {
    label: "Previous Releases & Rollback",
    tab: "about",
    settingKey: "rollback-version",
    keywords: [
      "rollback",
      "version",
      "previous",
      "release",
      "downgrade",
      "older",
      "history",
      "tag",
      "github",
      "installer",
    ],
  },
];

const FALLBACK_RELEASES = [
  {
    id: "v0.10.1",
    tag_name: "v0.10.1",
    name: "v0.10.1 — Typography, Paper Textures, Accessibility & Onboarding Studio",
    html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.1",
    prerelease: false,
  },
  {
    id: "v0.9.1",
    tag_name: "v0.9.1",
    name: "v0.9.1 — Hotfix: Backend Engine Startup & Diagnostics",
    html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.9.1",
    prerelease: false,
  },
  {
    id: "v0.8.5",
    tag_name: "v0.8.5",
    name: "v0.8.5 — Bug Fixes & Stability Improvements",
    html_url: "https://github.com/AashishH15/Lexicon/releases/tag/v0.8.5",
    prerelease: false,
  },
];

function getReleaseTitle(rel) {
  if (!rel) return "";
  if (rel.body) {
    const match = rel.body.match(/##\s*v?\d+\.\d+(?:\.\d+)?\s*[\u2014\-–]\s*([^\r\n]+)/);
    if (match && match[1]?.trim()) {
      return match[1].trim();
    }
  }
  if (rel.name) {
    const match = rel.name.match(/[\u2014\-–]\s*([^\r\n]+)/);
    if (match && match[1]?.trim()) {
      return match[1].trim();
    }
    if (rel.name !== rel.tag_name && !/^lexicon\s+v\d/i.test(rel.name.trim())) {
      return rel.name.trim();
    }
  }
  return "";
}

function formatTimestamp(ts) {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  const date = new Date(ts);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toolLabel(name) {
  if (!name) return "AI Tool";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function snippet(text, max = 120) {
  if (!text) return "";
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function shortcutKeysForDefinition(definition, bindings) {
  if (definition.displayKeys) return definition.displayKeys;
  return formatShortcutTokens(
    bindings?.[definition.id] || definition.defaultShortcut,
  );
}

export default function Settings({
  open,
  language,
  onLanguageChange,
  fontSize,
  onFontSizeChange,
  lineSpacing,
  onLineSpacingChange,
  editorWidth = SETTINGS_DEFAULTS.editorWidth,
  onEditorWidthChange,
  focusMode,
  onFocusModeChange,
  proseScanEnabled,
  onProseScanChange,
  betaOptIn,
  onBetaOptInChange,
  docxAuthor,
  onDocxAuthorChange,
  typographyPreset,
  onTypographyPresetChange,
  paperTexture,
  onPaperTextureChange,
  readingMode,
  onReadingModeChange,
  shortcuts = getDefaultShortcutBindings(),
  onShortcutChange,
  onResetShortcut,
  onResetAllShortcuts,
  onResetDefaults,
  onCheckForUpdates,
  updateState,
  onClose,
  focusSettingKey = null,
  onFocusSettingConsumed,
  initialAiStatus = null,
  userDictionary,
  onAddWord,
  onRemoveWord,
  documentHistory,
  transformHistory,
  autoDraftMode,
  onAutoDraftModeChange,
  onManualSave,
  onRestoreDraft,
  onReapplyTransform,
  onToggleDraftLock,
  onToggleTransformLock,
  onClearDrafts,
  onClearTransforms,
  continueLength = "auto",
  onContinueLengthChange,
  continueAuto = false,
  onContinueAutoChange,
  continueIdleSeconds = CONTINUE_IDLE_DEFAULT_SECONDS,
  onContinueIdleSecondsChange,
  continueTemperature = CONTINUE_TEMPERATURE_DEFAULT,
  onContinueTemperatureChange,
  activeModelDownload = null,
  onActiveTabChange = null,
  onStartModelDownload = null,
  onCancelModelDownload = null,
}) {
  const [activeTab, setActiveTab] = useState("general");
  const [extensionPaired, setExtensionPaired] = useState(false);
  const [extensionPairingLoading, setExtensionPairingLoading] = useState(false);
  const [extensionPairingCode, setExtensionPairingCode] = useState("");
  const [extensionPairingError, setExtensionPairingError] = useState("");
  const [extensionPairingBusy, setExtensionPairingBusy] = useState(false);

  useEffect(() => {
    onActiveTabChange?.(activeTab);
  }, [activeTab, onActiveTabChange]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const [resetMenuOpen, setResetMenuOpen] = useState(false);
  const [recordingShortcutId, setRecordingShortcutId] = useState(null);
  const [shortcutErrors, setShortcutErrors] = useState({});
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const resetMenuRef = useRef(null);
  const [interfaceZoomState, setInterfaceZoomState] =
    useState(getUiZoomState);
  const { percent: interfaceZoom, mode: interfaceMode } = interfaceZoomState;
  const [interfaceDragZoom, setInterfaceDragZoom] = useState(null);
  const interfaceDraggingRef = useRef(false);
  const interfaceDragZoomRef = useRef(null);
  const interfaceDragMovedRef = useRef(false);
  const interfaceZoomRef = useRef(interfaceZoom);
  interfaceZoomRef.current = interfaceZoom;
  const interfaceDragCleanupRef = useRef(null);
  const finishInterfaceDragRef = useRef(null);
  if (!finishInterfaceDragRef.current) {
    finishInterfaceDragRef.current = () => {
      if (!interfaceDraggingRef.current) return;
      interfaceDraggingRef.current = false;
      const nextPercent = interfaceDragZoomRef.current;
      const moved = interfaceDragMovedRef.current;
      interfaceDragZoomRef.current = null;
      interfaceDragMovedRef.current = false;
      interfaceDragCleanupRef.current?.();
      interfaceDragCleanupRef.current = null;
      setInterfaceDragZoom(null);
      if (
        nextPercent !== null &&
        (moved || nextPercent !== interfaceZoomRef.current)
      ) {
        setUiZoom(nextPercent);
      }
    };
  }
  const displayedInterfaceZoom = interfaceDragZoom ?? interfaceZoom;

  useEffect(() => {
    setInterfaceZoomState(getUiZoomState());
    return subscribeUiZoom((detail) => {
      setInterfaceZoomState({
        percent: detail.percent,
        mode: detail.mode ?? UI_ZOOM_MODE_MANUAL,
      });
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    setInterfaceZoomState(getUiZoomState());
  }, [open]);

  useEffect(() => {
    return () => {
      interfaceDragCleanupRef.current?.();
      interfaceDragCleanupRef.current = null;
      interfaceDraggingRef.current = false;
    };
  }, []);

  const interfaceZoomIsDefault =
    interfaceMode === UI_ZOOM_DEFAULT_MODE &&
    (interfaceMode === UI_ZOOM_MODE_AUTO ||
      interfaceZoom === UI_ZOOM_DEFAULT);

  const activeEditorWidth =
    EDITOR_WIDTHS.find((option) => option.id === editorWidth) ??
    EDITOR_WIDTHS.find(
      (option) => option.id === SETTINGS_DEFAULTS.editorWidth,
    ) ??
    EDITOR_WIDTHS[0];
  const activeEditorWidthIndex = EDITOR_WIDTHS.indexOf(activeEditorWidth);

  const isDefault =
    language === SETTINGS_DEFAULTS.language &&
    fontSize === SETTINGS_DEFAULTS.fontSize &&
    focusMode === SETTINGS_DEFAULTS.focusMode &&
    lineSpacing === SETTINGS_DEFAULTS.lineSpacing &&
    activeEditorWidth.id === SETTINGS_DEFAULTS.editorWidth &&
    proseScanEnabled === SETTINGS_DEFAULTS.proseScanEnabled &&
    continueLength === "auto" &&
    continueAuto === false &&
    continueIdleSeconds === CONTINUE_IDLE_DEFAULT_SECONDS &&
    continueTemperature === CONTINUE_TEMPERATURE_DEFAULT &&
    docxAuthor.trim() === SETTINGS_DEFAULTS.docxAuthor &&
    typographyPreset === SETTINGS_DEFAULTS.typographyPreset &&
    paperTexture === SETTINGS_DEFAULTS.paperTexture &&
    readingMode === SETTINGS_DEFAULTS.readingMode &&
    interfaceZoomIsDefault &&
    shortcutBindingsAreDefault(shortcuts);

  const updateBusy = ["checking", "installing"].includes(updateState?.status);
  const updateButtonLabel =
    updateState?.status === "checking"
      ? "Checking…"
      : updateState?.status === "installing"
        ? "Installing…"
        : "Check for updates";

  const customizedShortcutDefinitions = SHORTCUT_DEFINITIONS.filter(
    (definition) =>
      definition.customizable &&
      !shortcutsEqual(shortcuts?.[definition.id], definition.defaultShortcut),
  );
  const hasCustomizedShortcuts = customizedShortcutDefinitions.length > 0;

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, [activeTab]);

  useEffect(() => {
    if (open) return;
    setEditingShortcuts(false);
    setResetMenuOpen(false);
    setRecordingShortcutId(null);
    setShortcutErrors({});
  }, [open]);

  useEffect(() => {
    if (activeTab === "shortcuts") return;
    setResetMenuOpen(false);
    setRecordingShortcutId(null);
    setShortcutErrors({});
  }, [activeTab]);

  useEffect(() => {
    if (!resetMenuOpen) return;
    const handlePointerDown = (event) => {
      if (!resetMenuRef.current?.contains(event.target)) {
        setResetMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () =>
      document.removeEventListener("pointerdown", handlePointerDown);
  }, [resetMenuOpen]);

  function beginShortcutRecording(actionId) {
    if (!editingShortcuts) return;
    setRecordingShortcutId(actionId);
    setShortcutErrors((current) => ({ ...current, [actionId]: "" }));
  }

  function handleInterfaceZoomChange(nextPercent) {
    setUiZoom(nextPercent);
  }

  function handleInterfaceModeChange(nextMode) {
    void setUiZoomMode(nextMode);
  }

  function beginInterfaceZoomDrag() {
    if (interfaceDraggingRef.current) return;
    interfaceDraggingRef.current = true;
    interfaceDragZoomRef.current = interfaceZoomRef.current;
    interfaceDragMovedRef.current = false;
    setInterfaceDragZoom(interfaceZoomRef.current);
    const finish = finishInterfaceDragRef.current;
    const events = [
      "pointerup",
      "pointercancel",
      "mouseup",
      "touchend",
      "blur",
    ];
    for (const name of events) window.addEventListener(name, finish);
    interfaceDragCleanupRef.current = () => {
      for (const name of events) window.removeEventListener(name, finish);
    };
  }

  function handleInterfaceZoomInput(event) {
    const nextPercent = normalizeUiZoom(event.target.value);
    if (interfaceDraggingRef.current) {
      interfaceDragMovedRef.current = true;
      interfaceDragZoomRef.current = nextPercent;
      setInterfaceDragZoom(nextPercent);
      return;
    }
    handleInterfaceZoomChange(nextPercent);
  }

  function handleInterfaceZoomKeyDown(event) {
    let nextPercent;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        nextPercent = displayedInterfaceZoom - UI_ZOOM_STEP;
        break;
      case "ArrowRight":
      case "ArrowUp":
        nextPercent = displayedInterfaceZoom + UI_ZOOM_STEP;
        break;
      case "PageDown":
        nextPercent = displayedInterfaceZoom - INTERFACE_ZOOM_PAGE_STEP;
        break;
      case "PageUp":
        nextPercent = displayedInterfaceZoom + INTERFACE_ZOOM_PAGE_STEP;
        break;
      case "Home":
        nextPercent = UI_ZOOM_MIN;
        break;
      case "End":
        nextPercent = UI_ZOOM_MAX;
        break;
      default:
        return;
    }
    event.preventDefault();
    const normalized = normalizeUiZoom(nextPercent);
    if (interfaceDraggingRef.current) {
      interfaceDragMovedRef.current = false;
      interfaceDragZoomRef.current = normalized;
      interfaceZoomRef.current = normalized;
      setInterfaceDragZoom(normalized);
    }
    handleInterfaceZoomChange(normalized);
  }

  function handleResetAllDefaults() {
    void resetUiZoomToDefaults();
    onResetDefaults?.();
  }

  function cancelShortcutRecording(actionId) {
    setRecordingShortcutId((current) =>
      current === actionId ? null : current,
    );
    setShortcutErrors((current) => ({ ...current, [actionId]: "" }));
  }

  function toggleShortcutEditing() {
    if (editingShortcuts) {
      setEditingShortcuts(false);
      setRecordingShortcutId(null);
      setShortcutErrors({});
      return;
    }
    setEditingShortcuts(true);
  }

  function handleShortcutKeyDown(event, definition) {
    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      cancelShortcutRecording(definition.id);
      return;
    }

    if (isModifierKey(event.key)) {
      return;
    }

    const candidate = shortcutFromKeyboardEvent(event);
    const result = validateShortcutForDefinition(definition, candidate);
    if (!result.valid) {
      setShortcutErrors((current) => ({
        ...current,
        [definition.id]: result.error,
      }));
      return;
    }

    const conflict = findShortcutConflict(
      shortcuts,
      definition.id,
      result.shortcut,
    );
    if (conflict) {
      setShortcutErrors((current) => ({
        ...current,
        [definition.id]: `That shortcut is already assigned to ${conflict.action}. Choose a different combination.`,
      }));
      return;
    }

    onShortcutChange?.(definition.id, result.shortcut);
    setRecordingShortcutId(null);
    setShortcutErrors((current) => ({ ...current, [definition.id]: "" }));
  }

  // ── Dictionary tab local state ──────────────────────────────────────
  const [dictNewWord, setDictNewWord] = useState("");
  const [dictQuery, setDictQuery] = useState("");
  const [dictNotice, setDictNotice] = useState("");
  const dictInputRef = useRef(null);
  const [historyTab, setHistoryTab] = useState("drafts");
  const [histQuery, setHistQuery] = useState("");
  const [histCopiedId, setHistCopiedId] = useState(null);
  const histCopiedTimerRef = useRef(null);
  const [showRollback, setShowRollback] = useState(false);
  const [githubReleases, setGithubReleases] = useState([]);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState(false);

  useEffect(() => {
    if (!open || activeTab !== "browser-extensions") return undefined;
    let cancelled = false;
    const loadPairingStatus = () => {
      setExtensionPairingLoading(true);
      setExtensionPairingError("");
      getExtensionPairingStatus()
        .then((data) => {
          if (!cancelled) setExtensionPaired(Boolean(data?.paired));
        })
        .catch((error) => {
          if (!cancelled) {
            setExtensionPairingError(
              error?.message || "Could not load extension pairing status.",
            );
          }
        })
        .finally(() => {
          if (!cancelled) setExtensionPairingLoading(false);
        });
    };
    loadPairingStatus();
    window.addEventListener("focus", loadPairingStatus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", loadPairingStatus);
    };
  }, [open, activeTab]);

  useEffect(() => {
    if (open) return;
    setExtensionPairingCode("");
    setExtensionPairingError("");
  }, [open]);

  async function handleCreateExtensionPairingCode() {
    setExtensionPairingBusy(true);
    setExtensionPairingError("");
    try {
      const data = await createExtensionPairingCode();
      setExtensionPairingCode(String(data?.code || ""));
    } catch (error) {
      setExtensionPairingError(
        error?.message || "Could not create a pairing code.",
      );
    } finally {
      setExtensionPairingBusy(false);
    }
  }

  async function handleRevokeExtensionPairing() {
    setExtensionPairingBusy(true);
    setExtensionPairingError("");
    try {
      await revokeExtensionPairing();
      setExtensionPaired(false);
      setExtensionPairingCode("");
    } catch (error) {
      setExtensionPairingError(
        error?.message || "Could not revoke the extension pairing.",
      );
    } finally {
      setExtensionPairingBusy(false);
    }
  }

  useEffect(() => {
    if (!showRollback || githubReleases.length > 0 || releasesLoading) return;
    setReleasesLoading(true);
    setReleasesError(false);
    fetch("https://api.github.com/repos/AashishH15/Lexicon/releases", {
      headers: { Accept: "application/vnd.github+json" },
    })
      .then((res) => {
        if (!res.ok) throw new Error("GitHub API HTTP " + res.status);
        return res.json();
      })
      .then((data) => {
        const list = (Array.isArray(data) ? data : [])
          .filter((r) => !r.draft)
          .slice(0, 3);
        if (list.length > 0) {
          setGithubReleases(list);
        } else {
          setGithubReleases(FALLBACK_RELEASES);
        }
        setReleasesLoading(false);
      })
      .catch((err) => {
        console.warn("[Settings] Error fetching dynamic GitHub releases, using fallback catalog:", err);
        setGithubReleases(FALLBACK_RELEASES);
        setReleasesLoading(false);
      });
  }, [showRollback, githubReleases.length, releasesLoading]);

  useEffect(() => {
    if (activeTab !== "dictionary") return;
    const id = window.requestAnimationFrame(() =>
      dictInputRef.current?.focus()
    );
    return () => window.cancelAnimationFrame(id);
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "history") {
      setHistQuery("");
      setHistCopiedId(null);
      if (histCopiedTimerRef.current) {
        clearTimeout(histCopiedTimerRef.current);
        histCopiedTimerRef.current = null;
      }
    }
  }, [activeTab]);

  const visibleWords = (() => {
    const q = dictQuery.trim().toLowerCase();
    if (!q) return userDictionary;
    return userDictionary.filter((w) => w.toLowerCase().includes(q));
  })();

  const filteredDocs = (() => {
    const q = histQuery.trim().toLowerCase();
    if (!q) return documentHistory;
    return documentHistory.filter((d) => d.text.toLowerCase().includes(q));
  })();

  const filteredTransforms = (() => {
    const q = histQuery.trim().toLowerCase();
    if (!q) return transformHistory;
    return transformHistory.filter(
      (t) =>
        t.tool.toLowerCase().includes(q) ||
        t.sourceText.toLowerCase().includes(q) ||
        t.resultText.toLowerCase().includes(q)
    );
  })();

  function submitDictWord() {
    const word = dictNewWord.trim();
    if (!word) return;
    const result = onAddWord(word);
    if (result === "duplicate") {
      setDictNotice(`"${word}" is already in your dictionary.`);
    } else {
      setDictNotice("");
    }
    setDictNewWord("");
    dictInputRef.current?.focus();
  }

  function handleHistCopy(text, id) {
    navigator.clipboard.writeText(text);
    setHistCopiedId(id);
    if (histCopiedTimerRef.current) {
      clearTimeout(histCopiedTimerRef.current);
    }
    histCopiedTimerRef.current = setTimeout(() => {
      setHistCopiedId(null);
      histCopiedTimerRef.current = null;
    }, 1500);
  }

  const hasDrafts = documentHistory.length > 0;
  const hasTransforms = transformHistory.length > 0;
  const hasAny = hasDrafts || hasTransforms;
  const lockedDraftCount = documentHistory.filter((d) => d.locked).length;
  const lockedTransformCount = transformHistory.filter((t) => t.locked).length;
  const draftLockLimitReached = lockedDraftCount >= MAX_LOCKED_HISTORY_ITEMS;
  const transformLockLimitReached =
    lockedTransformCount >= MAX_LOCKED_HISTORY_ITEMS;

  const [highlightedKey, setHighlightedKey] = useState(null);
  const highlightTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Deep-link from outside Settings (e.g. header language button → Language).
  useEffect(() => {
    if (!open || !focusSettingKey) return;
    const item = SEARCH_INDEX.find((entry) => entry.settingKey === focusSettingKey);
    setActiveTab(item?.tab || "general");
    setHighlightedKey(focusSettingKey);
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedKey(null);
      highlightTimerRef.current = null;
    }, 2000);
    onFocusSettingConsumed?.();
  }, [open, focusSettingKey, onFocusSettingConsumed]);

  const searchResults = (() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];

    // Build shortcut search items dynamically
    const shortcutItems = SHORTCUT_DEFINITIONS.map((definition) => ({
      label: definition.action,
      tab: "shortcuts",
      settingKey: `shortcut-${definition.id}`,
      keywords: [
        definition.action.toLowerCase(),
        ...(definition.keywords || []),
        ...shortcutKeysForDefinition(definition, shortcuts).map((key) =>
          key.toLowerCase(),
        ),
      ],
    }));

    const allItems = [
      // Index items linking to specific settings
      ...SEARCH_INDEX,
      // Shortcut items
      ...shortcutItems,
    ];

    const matched = [];
    function itemMatchesQuery(item, query) {
      const label = item.label.toLowerCase();
      if (label.includes(query)) return true;
      if (item.keywords.some((k) => k.includes(query))) return true;
      // Multi-word queries: "send feedback" matches label/keywords that
      // cover each word even when no single keyword equals the full phrase.
      const haystack = [label, ...item.keywords].join(" ");
      const words = query.split(/\s+/).filter(Boolean);
      return words.length > 1 && words.every((word) => haystack.includes(word));
    }
    // Prefer specific setting keyword matches first so a query like
    // "feedback" lands on the feedback link, not the About tab / beta block.
    for (const item of allItems) {
      if (matched.length >= 8) break;
      if (matched.some((m) => m.tab === item.tab && m.label === item.label))
        continue;
      if (itemMatchesQuery(item, q)) {
        matched.push({
          label: item.label,
          tab: item.tab,
          settingKey: item.settingKey,
        });
      }
    }
    // Tab labels only when that tab has no stronger keyword hit yet.
    for (const tab of TABS) {
      if (matched.length >= 8) break;
      if (!tab.label.toLowerCase().includes(q)) continue;
      if (matched.some((m) => m.tab === tab.id)) continue;
      matched.push({
        label: tab.label,
        tab: tab.id,
        settingKey: `${tab.id}-section`,
      });
    }
    // Deduplicate by label
    const seen = new Set();
    return matched.filter((m) => {
      if (seen.has(m.label)) return false;
      seen.add(m.label);
      return true;
    });
  })();

  function handleSearchSelect(id, settingKey) {
    setActiveTab(id);
    setSearchQuery("");
    setSearchFocused(false);
    searchRef.current?.blur();

    if (settingKey) {
      setHighlightedKey(settingKey);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedKey(null);
        highlightTimerRef.current = null;
      }, 2000);
    }
  }

  useEffect(() => {
    if (!highlightedKey) return;
    const timer = setTimeout(() => {
      const el = document.querySelector(
        `[data-setting-key="${highlightedKey}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }, 100);
    return () => clearTimeout(timer);
  }, [highlightedKey, activeTab]);

  function getHighlightClass(
    key,
    { includeSpacing = true, includeRounded = true, includeBackground = true } = {}
  ) {
    const isHighlighted = highlightedKey === key;
    return (
      (includeSpacing ? "px-3 py-2 -mx-3 " : "") +
      (includeRounded ? "rounded-lg " : "") +
      "transition-all duration-1000 " +
      (isHighlighted
        ? "bg-[rgba(31,108,159,0.22)] ring-2 ring-[rgba(31,108,159,0.5)] shadow-sm"
        : includeBackground
          ? "bg-transparent ring-0 ring-transparent"
          : "ring-0 ring-transparent")
    );
  }

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-md px-4 transition-all duration-200"
      style={{ backdropFilter: "blur(2px)", WebkitBackdropFilter: "blur(2px)" }}
      onClick={onClose}
    >
      <div
        className="lex-settings-dialog flex h-[646px] max-h-[85vh] w-full max-w-[720px] flex-col overflow-hidden rounded-xl border border-hairline bg-white lex-card-enter"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <div className="flex items-center justify-between border-b border-hairline px-6 py-4">
          <p id="settings-title" className="font-mono text-[10px] uppercase tracking-widest text-muted">
            Settings
          </p>
          <button
            type="button"
            onClick={onClose}
            className="text-muted transition-transform duration-200 hover:scale-110 hover:text-ink"
            aria-label="Close settings"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Sidebar */}
          <nav className="flex w-44 shrink-0 flex-col overflow-visible border-r border-hairline">
            {/* Search */}
            <div className="border-b border-hairline px-2 py-2.5">
              <div className="relative">
                <MagnifyingGlass
                  size={14}
                  weight="bold"
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  ref={searchRef}
                  type="text"
                  placeholder="Search settings…"
                  aria-label="Search settings"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSearchQuery("");
                      searchRef.current?.blur();
                    }
                    if (e.key === "Enter" && searchResults.length > 0) {
                      handleSearchSelect(
                        searchResults[0].tab,
                        searchResults[0].settingKey
                      );
                    }
                  }}
                  className="w-full rounded-lg border lex-input-border bg-canvas py-1.5 pl-8 pr-2 font-sans text-xs text-ink placeholder-muted outline-none transition-colors focus:border-pale-blue-text"
                />
                {searchFocused &&
                  searchQuery.trim() &&
                  searchResults.length > 0 && (
                    <div className="absolute left-0 top-full z-20 mt-0.5 min-w-[280px] overflow-hidden rounded-lg border border-hairline bg-white shadow-lg">
                      {searchResults.map(({ label, tab, settingKey }) => {
                        const tabDef = TABS.find((t) => t.id === tab);
                        const Icon = tabDef?.icon || MagnifyingGlass;
                        return (
                          <button
                            key={`${tab}-${label}`}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSearchSelect(tab, settingKey);
                            }}
                            className="flex w-full items-center gap-3 px-3 py-2 text-left font-sans text-sm text-ink transition-colors hover:bg-hairline/50"
                          >
                            <Icon
                              size={16}
                              weight="regular"
                              className="text-muted"
                            />
                            <span className="flex-1">{label}</span>
                            <span className="font-sans text-[10px] text-muted">
                              {tabDef?.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
              </div>
            </div>

            <div className="flex flex-col gap-0.5 py-2 px-2">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={
                    "flex items-center gap-3 rounded-lg px-3 py-2 text-left font-sans text-xs transition-colors " +
                    (activeTab === id
                      ? "bg-[rgba(31,108,159,0.15)] font-medium text-ink"
                      : "text-muted hover:bg-hairline/50 hover:text-ink")
                  }
                >
                  <Icon
                    size={16}
                    weight={activeTab === id ? "fill" : "regular"}
                  />
                  {label}
                </button>
              ))}
            </div>

            <div
              data-setting-key="reset-defaults"
              className={`mt-auto border-t border-hairline px-2 py-3 ${getHighlightClass("reset-defaults", { includeSpacing: false, includeRounded: false })}`}
            >
              <button
                type="button"
                onClick={handleResetAllDefaults}
                disabled={isDefault}
                className="flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 font-sans text-xs text-muted transition-colors hover:bg-hairline/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowCounterClockwise size={14} weight="bold" />
                Reset to Default
              </button>
            </div>
          </nav>

          {/* Right pane */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* Active Panel */}
            <div
              ref={panelRef}
              className={
                "lex-scroll min-h-0 min-w-0 flex-1 pt-6 px-8 pb-8 " +
                (activeTab === "actions"
                  ? "flex flex-col overflow-hidden"
                  : "overflow-y-auto")
              }
            >
              {/* ── General ── */}
              {activeTab === "general" && (
                <div className="space-y-2.5">
                  <h2 className="font-serif text-xl font-bold text-ink pb-1">
                    General
                  </h2>

                  <div
                    data-setting-key="language"
                    className={getHighlightClass("language")}
                  >
                    <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted">
                      Language
                      <span className="group relative inline-flex normal-case tracking-normal">
                        <Info
                          size={12}
                          weight="bold"
                          className="text-muted"
                          aria-label="Language info"
                        />
                        <span className="pointer-events-none absolute left-0 top-5 z-20 w-56 rounded-md border border-hairline bg-white p-2.5 font-sans text-[11px] leading-relaxed text-muted opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
                          If a selected language doesn&apos;t load or apply
                          correctly in Lexicon, please take a screenshot and
                          send it through the feedback form.
                        </span>
                      </span>
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Sets the spelling and grammar rules used when
                      proofreading.
                    </p>
                    <div className="mt-3">
                      <LanguageDropdown
                        options={LANGUAGES}
                        value={language}
                        onChange={onLanguageChange}
                      />
                    </div>
                  </div>

                  <div
                    data-setting-key="focus-mode"
                    className={`flex items-start justify-between gap-4 ${getHighlightClass("focus-mode")}`}
                  >
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                        Focus Mode
                      </p>
                      <p className="mt-1 font-sans text-xs text-muted">
                        Collapses both side panels for a distraction-free
                        writing view. Hover a screen-edge rail to peek a panel
                        open; it auto-closes when you move away.
                      </p>
                    </div>
                    <div className="pt-0.5">
                      <Toggle
                        checked={focusMode}
                        onChange={onFocusModeChange}
                        label="Toggle focus mode"
                      />
                    </div>
                  </div>

                  <div
                    data-setting-key="prose-scan"
                    className={`flex items-start justify-between gap-4 ${getHighlightClass("prose-scan")}`}
                  >
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                        Scan Prose &amp; Style
                      </p>
                      <p className="mt-1 font-sans text-xs text-muted">
                        Detects passive voice, wordy phrases, filler and
                        hedging language, and repetitive sentence openers. Turn
                        off to avoid subjective style flags in clean copy.
                      </p>
                    </div>
                    <div className="pt-0.5">
                      <Toggle
                        checked={proseScanEnabled}
                        onChange={onProseScanChange}
                        label="Toggle prose and style scanning"
                      />
                    </div>
                  </div>

                  <div className="mt-6 flex items-center gap-2">
                    <span className="h-px flex-1 bg-hairline" />
                    <span className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Export
                    </span>
                    <span className="h-px flex-1 bg-hairline" />
                  </div>

                  <div
                    data-setting-key="docx-author"
                    className={getHighlightClass("docx-author")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Default Author / Reviewer Name
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Pre-fills the tracked-suggestions author for DOCX exports.
                      Word shows this name next to every redline. Leave blank to
                      export without a reviewer name.
                    </p>
                    <input
                      type="text"
                      value={docxAuthor}
                      onChange={(event) =>
                        onDocxAuthorChange(event.target.value)
                      }
                      placeholder="Lex"
                      aria-label="Default author / reviewer name"
                      className="mt-3 w-full rounded border lex-input-border bg-canvas px-3 py-2 font-sans text-sm text-ink outline-none transition-colors placeholder:text-muted focus:border-muted"
                    />
                  </div>


                </div>
              )}

              {/* ── Appearance ── */}
              {activeTab === "appearance" && (
                <div className="space-y-2.5">
                  <h2 className="font-serif text-xl font-bold text-ink pb-1">
                    Appearance
                  </h2>

                  <div
                    data-setting-key="interface-size"
                    className={getHighlightClass("interface-size")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Interface Size
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Scales menus and panels in the desktop app. It does not
                      change the editor Font Size.
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <div
                        role="group"
                        aria-label="Interface zoom mode"
                        className="inline-flex overflow-hidden rounded border border-hairline bg-canvas"
                      >
                        {[UI_ZOOM_MODE_AUTO, UI_ZOOM_MODE_MANUAL].map(
                          (mode, i) => {
                            const active = interfaceMode === mode;
                            return (
                              <button
                                key={mode}
                                type="button"
                                onClick={() => handleInterfaceModeChange(mode)}
                                aria-pressed={active}
                                className={
                                  "px-3 py-1.5 font-mono text-[11px] uppercase leading-none tracking-widest transition-colors " +
                                  (i > 0 ? "border-l border-hairline " : "") +
                                  (active
                                    ? "bg-pale-blue text-ink"
                                    : "bg-transparent text-muted hover:text-ink")
                                }
                              >
                                {mode === UI_ZOOM_MODE_AUTO ? "Auto" : "Manual"}
                              </button>
                            );
                          },
                        )}
                      </div>
                      <span className="font-sans text-[11px] leading-snug text-muted">
                        {interfaceMode === UI_ZOOM_MODE_AUTO
                          ? "Scales automatically on launch, maximize, and fullscreen."
                          : "Uses the selected size. Shortcuts switch to Manual."}
                      </span>
                    </div>
                    <div className="lex-zoom-control mt-3 flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <input
                          type="range"
                          min={UI_ZOOM_MIN}
                          max={UI_ZOOM_MAX}
                          step={UI_ZOOM_STEP}
                          value={displayedInterfaceZoom}
                          aria-label="Interface size"
                          aria-valuetext={`${displayedInterfaceZoom}%`}
                          onChange={handleInterfaceZoomInput}
                          onPointerDown={beginInterfaceZoomDrag}
                          onMouseDown={beginInterfaceZoomDrag}
                          onKeyDown={handleInterfaceZoomKeyDown}
                          onBlur={() => finishInterfaceDragRef.current?.()}
                          className="lex-zoom-slider w-full"
                          style={{
                            "--lex-slider-fill-percent": `${((displayedInterfaceZoom - UI_ZOOM_MIN) / (UI_ZOOM_MAX - UI_ZOOM_MIN)) * 100}%`,
                          }}
                        />
                        <div className="relative mt-1 h-4">
                          {UI_INTERFACE_SIZE_STOPS.map((stop) => {
                            const active = displayedInterfaceZoom === stop;
                            const position =
                              (stop - UI_ZOOM_MIN) /
                              (UI_ZOOM_MAX - UI_ZOOM_MIN);
                            return (
                              <button
                                key={stop}
                                type="button"
                                onClick={() => handleInterfaceZoomChange(stop)}
                                aria-pressed={active}
                                style={{
                                  left: `calc(8px + (100% - 16px) * ${position})`,
                                }}
                                className={
                                  "lex-zoom-stop absolute top-0 -translate-x-1/2 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[10px] leading-none tracking-wide transition-colors " +
                                  (active
                                    ? "bg-pale-blue text-ink"
                                    : "text-muted hover:text-ink")
                                }
                              >
                                {stop}%
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <output
                        data-testid="interface-size-readout"
                        className="h-5 w-12 shrink-0 text-right font-mono text-sm leading-5 text-ink"
                      >
                        {displayedInterfaceZoom}%
                      </output>
                    </div>
                  </div>

                  <div
                    data-setting-key="font-size"
                    className={getHighlightClass("font-size")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Font Size
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Scales the text in the editor for comfortable reading.
                    </p>
                    <div className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / FONT_SIZES.length}%`,
                          transform: `translateX(${FONT_SIZES.indexOf(fontSize) * 100}%)`,
                        }}
                      />
                      {FONT_SIZES.map((size, i) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => onFontSizeChange(size)}
                          className={
                            "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                            (i > 0 ? "border-l border-hairline " : "") +
                            (fontSize === size
                              ? "text-ink"
                              : "bg-transparent text-muted hover:text-ink")
                          }
                        >
                          {size}px
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    data-setting-key="line-spacing"
                    className={getHighlightClass("line-spacing")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Line Spacing
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Adjust text row height for layout readability.
                    </p>
                    <div className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / LINE_SPACINGS.length}%`,
                          transform: `translateX(${LINE_SPACINGS.findIndex((o) => o.value === lineSpacing) * 100}%)`,
                        }}
                      />
                      {LINE_SPACINGS.map((option, i) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => onLineSpacingChange(option.value)}
                          className={
                            "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                            (i > 0 ? "border-l border-hairline " : "") +
                            (lineSpacing === option.value
                              ? "text-ink"
                              : "bg-transparent text-muted hover:text-ink")
                          }
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    data-setting-key="editor-width"
                    className={getHighlightClass("editor-width")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Editor Width
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Sets the editor column width on screen. Print, PDF, and
                      DOCX exports keep their own layout.
                    </p>
                    <div
                      role="group"
                      aria-label="Editor width"
                      className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas"
                    >
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / EDITOR_WIDTHS.length}%`,
                          transform: `translateX(${activeEditorWidthIndex * 100}%)`,
                        }}
                      />
                      {EDITOR_WIDTHS.map((option, i) => {
                        const active = activeEditorWidth.id === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => onEditorWidthChange?.(option.id)}
                            aria-pressed={active}
                            className={
                              "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                              (i > 0 ? "border-l border-hairline " : "") +
                              (active
                                ? "text-ink"
                                : "bg-transparent text-muted hover:text-ink")
                            }
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    data-setting-key="typography-preset"
                    className={getHighlightClass("typography-preset")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Typography Preset
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Body and heading fonts for the editor. Screen only;
                      print and PDF exports keep their own themes.
                    </p>
                    <div className="mt-3 flex flex-col gap-2">
                      {TYPOGRAPHY_PRESETS.map((preset) => {
                        const active = typographyPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => onTypographyPresetChange(preset.id)}
                            className={
                              "rounded-xl border px-4 py-2.5 text-left transition-colors " +
                              (active
                                ? "border-ink bg-white ring-1 ring-ink"
                                : "border-hairline bg-white hover:border-muted")
                            }
                          >
                            <span
                              className="block font-sans text-sm font-medium text-ink"
                              style={{
                                fontFamily: preset.bodyFontStack.join(", "),
                              }}
                            >
                              {preset.label}
                            </span>
                            <span className="mt-0.5 block font-sans text-xs leading-relaxed text-muted">
                              {preset.description}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    data-setting-key="paper-texture"
                    className={getHighlightClass("paper-texture")}
                  >
                    <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted">
                      Paper Texture
                      <span className="rounded border border-hairline px-1.5 py-px font-mono text-[9px] uppercase tracking-wider text-muted">
                        Beta
                      </span>
                      <span className="group relative inline-flex normal-case tracking-normal">
                        <Info
                          size={12}
                          weight="bold"
                          className="text-muted"
                          aria-label="Paper texture beta info"
                        />
                        <span className="pointer-events-none absolute left-0 top-5 z-20 w-56 rounded-md border border-hairline bg-white p-2.5 font-sans text-[11px] leading-relaxed text-muted opacity-0 shadow-sm transition-opacity duration-150 group-hover:opacity-100">
                          Paper textures are in beta and some edge cases may
                          remain. If you find one, please take a screenshot and
                          send it through the feedback form.
                        </span>
                      </span>
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Paper texture (page + surround, designed pairs). Screen
                      only. Exports always print on a plain white page.
                    </p>
                    <div className="mt-3 flex flex-col gap-2">
                      {PAPER_TEXTURES.map((texture) => {
                        const active = paperTexture === texture.id;
                        return (
                          <button
                            key={texture.id}
                            type="button"
                            onClick={() => onPaperTextureChange(texture.id)}
                            className={
                              "flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left transition-colors " +
                              (active
                                ? "border-ink bg-white ring-1 ring-ink"
                                : "border-hairline bg-white hover:border-muted")
                            }
                          >
                            <span>
                              <span className="block font-sans text-sm font-medium text-ink">
                                {texture.label}
                              </span>
                              <span className="mt-0.5 block font-sans text-xs leading-relaxed text-muted">
                                Page{" "}
                                <span className="font-mono">
                                  {texture.pageColor}
                                </span>{" "}
                                · Surround{" "}
                                <span className="font-mono">
                                  {texture.surroundColor}
                                </span>
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              <span
                                className="h-4 w-4 rounded border border-hairline"
                                style={{ backgroundColor: texture.pageColor }}
                                title={`Page ${texture.pageColor}`}
                              />
                              <span
                                className="h-4 w-4 rounded border border-hairline"
                                style={{ backgroundColor: texture.surroundColor }}
                                title={`Surround ${texture.surroundColor}`}
                              />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    data-setting-key="reading-mode"
                    className={getHighlightClass("reading-mode")}
                  >
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Reading Mode
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Choose how text appears while you read: plain text,
                      bold word starts (Bionic), or the OpenDyslexic typeface.
                    </p>
                    <div className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / READING_MODES.length}%`,
                          transform: `translateX(${READING_MODES.findIndex((o) => o.id === readingMode) * 100}%)`,
                        }}
                      />
                      {READING_MODES.map((option, i) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => onReadingModeChange(option.id)}
                          className={
                            "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                            (i > 0 ? "border-l border-hairline " : "") +
                            (readingMode === option.id
                              ? "text-ink"
                              : "bg-transparent text-muted hover:text-ink")
                          }
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ── Your Dictionary ── */}
              {activeTab === "dictionary" && (
                <div
                  data-setting-key="dictionary-section"
                  className={`space-y-5 ${getHighlightClass("dictionary-section")}`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="font-serif text-xl font-bold text-ink">
                      Your Dictionary
                    </h2>
                    {userDictionary.length > 0 && (
                      <span className="font-sans text-xs text-muted">
                        {userDictionary.length} word
                        {userDictionary.length === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>

                  <div>
                    <p className="font-sans text-xs text-muted">
                      Words you add are ignored by proofreading. Add or remove
                      words below; changes apply to the next check.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <input
                        ref={dictInputRef}
                        type="text"
                        value={dictNewWord}
                        onChange={(event) => {
                          setDictNewWord(event.target.value);
                          if (dictNotice) setDictNotice("");
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            submitDictWord();
                          }
                        }}
                        placeholder="Add a word…"
                        aria-label="Add a word to the dictionary"
                        className="min-w-0 flex-1 rounded border lex-input-border bg-canvas px-3 py-2 font-sans text-sm text-ink outline-none focus:border-muted"
                      />
                      <button
                        type="button"
                        onClick={submitDictWord}
                        aria-label="Add word to dictionary"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-hairline bg-canvas text-muted transition-colors hover:border-muted hover:text-ink"
                      >
                        <Plus size={16} weight="bold" />
                      </button>
                    </div>
                    {dictNotice && (
                      <p className="mt-2 font-sans text-xs text-muted">
                        {dictNotice}
                      </p>
                    )}
                  </div>

                  <div>
                    {userDictionary.length === 0 ? (
                      <p className="font-sans text-sm text-muted">
                        No words added yet.
                      </p>
                    ) : (
                      <>
                        <div className="relative mb-3">
                          <MagnifyingGlass
                            size={14}
                            weight="bold"
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                          />
                          <input
                            type="text"
                            value={dictQuery}
                            onChange={(event) =>
                              setDictQuery(event.target.value)
                            }
                            placeholder="Filter words…"
                            aria-label="Filter words"
                            className="w-full rounded border border-hairline bg-canvas py-2 pl-8 pr-3 font-sans text-sm text-ink outline-none focus:border-muted"
                          />
                        </div>
                        {visibleWords.length === 0 ? (
                          <p className="font-sans text-sm text-muted">
                            No matches.
                          </p>
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {visibleWords.map((word) => (
                              <li
                                key={word}
                                className="flex items-center justify-between gap-2 rounded border border-hairline bg-canvas px-3 py-2"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <BookBookmark
                                    size={14}
                                    weight="bold"
                                    className="shrink-0 text-muted"
                                  />
                                  <span className="truncate font-sans text-sm text-ink">
                                    {word}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onRemoveWord(word)}
                                  aria-label={`Remove ${word} from dictionary`}
                                  className="shrink-0 rounded p-1 text-muted transition-colors hover:text-red-600"
                                >
                                  <TrashSimple size={15} weight="bold" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ── History & Drafts ── */}
              {activeTab === "history" && (
                <div
                  data-setting-key="history-section"
                  className={`flex h-full flex-col ${getHighlightClass("history-section")}`}
                >
                  <h2 className="font-serif text-xl font-bold text-ink">
                    History &amp; Drafts
                  </h2>

                  <div className="mt-4 flex items-center gap-4 border-b border-hairline pb-2">
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryTab("drafts");
                        setHistQuery("");
                      }}
                      className={
                        "font-mono text-[10px] uppercase tracking-wider transition-colors " +
                        (historyTab === "drafts"
                          ? "font-semibold text-ink"
                          : "text-muted hover:text-ink")
                      }
                    >
                      Draft Snapshots
                      {hasDrafts > 0 && (
                        <span className="ml-1.5 rounded-full bg-hairline px-1.5 py-0.5 text-[10px] text-muted">
                          {documentHistory.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryTab("transforms");
                        setHistQuery("");
                      }}
                      className={
                        "font-mono text-[10px] uppercase tracking-wider transition-colors " +
                        (historyTab === "transforms"
                          ? "font-semibold text-ink"
                          : "text-muted hover:text-ink")
                      }
                    >
                      AI Generations
                      {hasTransforms > 0 && (
                        <span className="ml-1.5 rounded-full bg-hairline px-1.5 py-0.5 text-[10px] text-muted">
                          {transformHistory.length}
                        </span>
                      )}
                    </button>
                  </div>

                  {historyTab === "drafts" && (
                    <div className="flex items-center gap-2 border-b border-hairline py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                          Auto-save
                        </span>
                        <Toggle
                          checked={autoDraftMode}
                          onChange={onAutoDraftModeChange}
                          label="Toggle auto-save drafts"
                        />
                      </div>
                      <div className="relative group">
                        <Info
                          size={14}
                          weight="bold"
                          className="text-muted cursor-help"
                        />
                        <div className="pointer-events-none absolute left-0 top-6 z-10 w-56 rounded-lg border border-hairline bg-white px-3 py-2 shadow-lg opacity-0 transition-opacity group-hover:opacity-100">
                          <p className="font-sans text-[11px] leading-snug text-ink">
                            <strong>Auto:</strong> saves 3 seconds after you
                            stop typing.
                          </p>
                          <p className="mt-1 font-sans text-[11px] leading-snug text-ink">
                            <strong>Manual:</strong> only saves when you click
                            &ldquo;Save Draft.&rdquo;
                          </p>
                          <p className="mt-1 font-sans text-[11px] leading-snug text-muted">
                            Up to {MAX_HISTORY_ITEMS} save points are kept (at
                            most {MAX_LOCKED_HISTORY_ITEMS} locked, so at least{" "}
                            {MIN_UNLOCKED_HISTORY_ITEMS} recent unlocked saves
                            always stay available).
                          </p>
                        </div>
                      </div>
                      {!autoDraftMode && (
                        <button
                          type="button"
                          onClick={onManualSave}
                          className="ml-auto flex items-center gap-1 rounded border border-hairline bg-white px-2 py-1 font-sans text-[11px] text-ink transition-colors hover:bg-hairline/60"
                          aria-label="Save current draft"
                        >
                          <FloppyDisk size={12} weight="bold" />
                          Save Draft
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2 border-b border-hairline py-2.5">
                    <div className="relative flex-1">
                      <MagnifyingGlass
                        size={14}
                        weight="bold"
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                      />
                      <input
                        type="text"
                        value={histQuery}
                        onChange={(e) => setHistQuery(e.target.value)}
                        placeholder={
                          historyTab === "drafts"
                            ? "Search drafts…"
                            : "Search generations…"
                        }
                        aria-label="Search history"
                        className="w-full rounded border border-hairline bg-canvas py-1.5 pl-8 pr-3 font-sans text-xs text-ink outline-none focus:border-muted"
                      />
                    </div>
                    {hasAny && (
                      <button
                        type="button"
                        onClick={() => {
                          if (historyTab === "drafts") onClearDrafts();
                          else onClearTransforms();
                        }}
                        className="flex items-center gap-1 rounded px-2 py-1.5 font-sans text-xs text-muted transition-colors hover:text-red-600"
                        aria-label="Clear history"
                      >
                        <TrashSimple size={13} weight="bold" />
                        Clear
                      </button>
                    )}
                  </div>

                  {((historyTab === "drafts" && draftLockLimitReached) ||
                    (historyTab === "transforms" &&
                      transformLockLimitReached)) && (() => {
                        const isDrafts = historyTab === "drafts";
                        const count = isDrafts
                          ? lockedDraftCount
                          : lockedTransformCount;
                        const label = isDrafts ? "drafts" : "generations";
                        return (
                          <div
                            role="status"
                            className="mt-2.5 flex items-start gap-2 rounded-lg border border-pale-yellow bg-pale-yellow-bg px-3 py-2 font-sans text-[11px] leading-snug text-amber-900"
                          >
                            <Warning
                              size={14}
                              weight="bold"
                              className="mt-0.5 shrink-0 text-amber-700"
                            />
                            <span>
                              {count > MAX_LOCKED_HISTORY_ITEMS
                                ? `${count} ${label} are locked (limit is ${MAX_LOCKED_HISTORY_ITEMS}). Your ${MIN_UNLOCKED_HISTORY_ITEMS} latest unlocked saves are still kept, but unlock some entries before locking more.`
                                : `Maximum ${MAX_LOCKED_HISTORY_ITEMS} locked ${label} reached. Your ${MIN_UNLOCKED_HISTORY_ITEMS} latest unlocked saves remain kept. Unlock an entry to lock another.`}
                            </span>
                          </div>
                        );
                      })()}

                  <div className="lex-scroll min-h-0 flex-1 overflow-y-auto pt-3">
                    {historyTab === "drafts" && (
                      <>
                        {!hasDrafts ? (
                          <div className="flex flex-col items-center gap-2 py-8 text-muted">
                            <FileText size={28} weight="thin" />
                            <p className="font-sans text-sm">
                              No draft snapshots yet.
                            </p>
                            <p className="font-sans text-xs">
                              {autoDraftMode
                                ? "Drafts are auto-saved 3 seconds after you stop typing."
                                : 'Click "Save Draft" above to save the current document.'}
                            </p>
                          </div>
                        ) : filteredDocs.length === 0 ? (
                          <p className="py-6 text-center font-sans text-sm text-muted">
                            No drafts match your search.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {filteredDocs.map((draft) => (
                              <div
                                key={draft.id}
                                className="rounded-lg border border-hairline bg-canvas p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <p className="flex items-center gap-1.5 font-sans text-xs text-ink">
                                      <ClockCounterClockwise
                                        size={12}
                                        weight="bold"
                                        className="shrink-0 text-muted"
                                      />
                                      {formatTimestamp(draft.timestamp)}
                                    </p>
                                    <p className="mt-0.5 font-sans text-[11px] text-muted">
                                      {draft.wordCount}{" "}
                                      {draft.wordCount === 1 ? "word" : "words"}
                                      {" · "}
                                      {draft.charCount}{" "}
                                      {draft.charCount === 1 ? "char" : "chars"}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 gap-1">
                                    <button
                                      type="button"
                                      onClick={() => onRestoreDraft(draft)}
                                      className="flex items-center gap-1 rounded border border-hairline bg-white px-2 py-1 font-sans text-[11px] text-ink transition-colors hover:bg-hairline/60"
                                      aria-label="Restore this draft"
                                      title="Restore (replaces current document)"
                                    >
                                      <ArrowCounterClockwise
                                        size={12}
                                        weight="bold"
                                      />
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleHistCopy(draft.text, draft.id)
                                      }
                                      className={
                                        "flex items-center gap-1 rounded border px-2 py-1 font-sans text-[11px] transition-colors " +
                                        (histCopiedId === draft.id
                                          ? "border-green-400 bg-green-50 text-green-700"
                                          : "border-hairline bg-white text-ink hover:bg-hairline/60")
                                      }
                                      aria-label="Copy draft text"
                                      title="Copy to clipboard"
                                    >
                                      {histCopiedId === draft.id ? (
                                        <Check size={12} weight="bold" />
                                      ) : (
                                        <Copy size={12} weight="bold" />
                                      )}
                                      {histCopiedId === draft.id
                                        ? "Copied"
                                        : "Copy"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        !draft.locked && draftLockLimitReached
                                      }
                                      onClick={() =>
                                        onToggleDraftLock(draft.id)
                                      }
                                      className={
                                        "flex items-center gap-1 rounded border px-2 py-1 font-sans text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 " +
                                        (draft.locked
                                          ? "border-pale-green-text/20 bg-pale-green text-pale-green-text"
                                          : "border-hairline bg-white text-muted hover:text-ink")
                                      }
                                      aria-label={
                                        draft.locked
                                          ? "Unlock this draft"
                                          : "Lock this draft"
                                      }
                                      title={
                                        draft.locked
                                          ? "Locked — survives clear and cap"
                                          : draftLockLimitReached
                                            ? `Lock limit reached (${MAX_LOCKED_HISTORY_ITEMS} max) — unlock an entry first`
                                            : "Lock to protect from clear and cap"
                                      }
                                    >
                                      {draft.locked ? (
                                        <LockSimple size={12} weight="fill" />
                                      ) : (
                                        <LockSimpleOpen
                                          size={12}
                                          weight="bold"
                                        />
                                      )}
                                    </button>
                                  </div>
                                </div>
                                <p className="mt-1.5 line-clamp-2 font-sans text-[11px] leading-snug text-muted">
                                  {snippet(draft.text, 200)}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    {historyTab === "transforms" && (
                      <>
                        {!hasTransforms ? (
                          <div className="flex flex-col items-center gap-2 py-8 text-muted">
                            <Robot size={28} weight="thin" />
                            <p className="font-sans text-sm">
                              No AI generations yet.
                            </p>
                            <p className="font-sans text-xs">
                              Use Rewrite, Tone, or other AI tools and results
                              will appear here.
                            </p>
                          </div>
                        ) : filteredTransforms.length === 0 ? (
                          <p className="py-6 text-center font-sans text-sm text-muted">
                            No generations match your search.
                          </p>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {filteredTransforms.map((entry) => {
                              const isInsertOnly =
                                entry.tool === CONTINUE_TOOL_NAME ||
                                entry.mode === "insert";
                              return (
                              <div
                                key={entry.id}
                                className="rounded-lg border border-hairline bg-canvas p-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <span className="inline-block rounded bg-hairline px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                                      {toolLabel(entry.tool)}
                                    </span>
                                    <p className="mt-1 flex items-center gap-1.5 font-sans text-[11px] text-muted">
                                      <ClockCounterClockwise
                                        size={11}
                                        weight="bold"
                                        className="shrink-0"
                                      />
                                      {formatTimestamp(entry.timestamp)}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 gap-1">
                                    <button
                                      type="button"
                                      onClick={() => onReapplyTransform(entry)}
                                      className="flex items-center gap-1 rounded border border-hairline bg-white px-2 py-1 font-sans text-[11px] text-ink transition-colors hover:bg-hairline/60"
                                      aria-label={
                                        isInsertOnly
                                          ? "Insert at cursor"
                                          : "Re-apply to editor"
                                      }
                                      title={
                                        isInsertOnly
                                          ? "Insert continuation at cursor"
                                          : "Re-apply to editor"
                                      }
                                    >
                                      <ArrowCounterClockwise
                                        size={12}
                                        weight="bold"
                                      />
                                      {isInsertOnly ? "Insert" : "Apply"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleHistCopy(
                                          entry.resultText,
                                          entry.id
                                        )
                                      }
                                      className={
                                        "flex items-center gap-1 rounded border px-2 py-1 font-sans text-[11px] transition-colors " +
                                        (histCopiedId === entry.id
                                          ? "border-green-400 bg-green-50 text-green-700"
                                          : "border-hairline bg-white text-ink hover:bg-hairline/60")
                                      }
                                      aria-label="Copy output"
                                      title="Copy to clipboard"
                                    >
                                      {histCopiedId === entry.id ? (
                                        <Check size={12} weight="bold" />
                                      ) : (
                                        <Copy size={12} weight="bold" />
                                      )}
                                      {histCopiedId === entry.id
                                        ? "Copied"
                                        : "Copy"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        !entry.locked &&
                                        transformLockLimitReached
                                      }
                                      onClick={() =>
                                        onToggleTransformLock(entry.id)
                                      }
                                      className={
                                        "flex items-center gap-1 rounded border px-2 py-1 font-sans text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 " +
                                        (entry.locked
                                          ? "border-pale-green-text/20 bg-pale-green text-pale-green-text"
                                          : "border-hairline bg-white text-muted hover:text-ink")
                                      }
                                      aria-label={
                                        entry.locked
                                          ? "Unlock this generation"
                                          : "Lock this generation"
                                      }
                                      title={
                                        entry.locked
                                          ? "Locked — survives clear and cap"
                                          : transformLockLimitReached
                                            ? `Lock limit reached (${MAX_LOCKED_HISTORY_ITEMS} max) — unlock an entry first`
                                            : "Lock to protect from clear and cap"
                                      }
                                    >
                                      {entry.locked ? (
                                        <LockSimple size={12} weight="fill" />
                                      ) : (
                                        <LockSimpleOpen
                                          size={12}
                                          weight="bold"
                                        />
                                      )}
                                    </button>
                                  </div>
                                </div>
                                <div className="mt-2 grid grid-cols-2 gap-2">
                                  <div>
                                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted">
                                      Input
                                    </p>
                                    <p className="mt-0.5 line-clamp-2 font-sans text-[11px] leading-snug text-muted">
                                      {snippet(entry.sourceText, 100)}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted">
                                      Output
                                    </p>
                                    <p className="mt-0.5 line-clamp-2 font-sans text-[11px] leading-snug text-ink">
                                      {snippet(entry.resultText, 100)}
                                    </p>
                                  </div>
                                </div>
                              </div>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* ── Lex's Engine ── */}
              {activeTab === "ai" && (
                <div
                  data-setting-key="lex-engine-section"
                  className={getHighlightClass("lex-engine-section")}
                >
                  <h2 className="font-serif text-xl font-bold text-ink">
                    Lex's Engine
                  </h2>
                  <p className="mt-5 font-mono text-[10px] uppercase tracking-widest text-muted">
                    Lex's Model
                  </p>
                  <p className="mt-1 font-sans text-xs text-muted">
                    Runs locally by default. Download a local AI model or use
                    your own Ollama or LM Studio server; a network URL you
                    configure may receive the text and prompt sent to it. Your
                    selection is saved and used until changed.
                  </p>
                  <div className="mt-3">
                    <ModelManager
                      mode="settings"
                      initialStatus={initialAiStatus}
                      activeDownload={activeModelDownload}
                      onStartDownload={onStartModelDownload}
                      onCancelDownload={onCancelModelDownload}
                      onPreferenceChange={(pref) =>
                        setAiPreference(
                          pref.backend,
                          pref.model_key,
                          pref.ollama_model || "",
                          pref.lmstudio_model || "",
                          pref.lmstudio_url ?? null,
                          pref.lmstudio_api_key ?? null,
                          pref.device ?? null
                        )
                      }
                      onConfigured={() =>
                        window.dispatchEvent(
                          new CustomEvent("lexicon:ai-configured")
                        )
                      }
                    />
                  </div>
                </div>
              )}

              {/* ── Custom Actions ── */}
              {activeTab === "actions" && (
                <div
                  data-setting-key="custom-actions-section"
                  className={`flex min-h-0 flex-1 flex-col ${getHighlightClass("custom-actions-section")}`}
                >
                  <h2 className="font-serif text-xl font-bold text-ink shrink-0 pb-3">
                    Custom Actions
                  </h2>
                  <CustomToolsSettings />
                </div>
              )}

              {/* ── Continue ── */}
              {activeTab === "continue" && (
                <div
                  data-setting-key="continue-section"
                  className={`space-y-5 ${getHighlightClass("continue-section")}`}
                >
                  <h2 className="font-serif text-xl font-bold text-ink">
                    Continue
                  </h2>
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Suggestion Length
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Target length for inline suggestions. Auto adapts to your
                      surrounding prose.
                    </p>
                    <div className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / CONTINUE_LENGTH_OPTIONS.length}%`,
                          transform: `translateX(${Math.max(0, CONTINUE_LENGTH_OPTIONS.findIndex((option) => option.value === continueLength)) * 100}%)`,
                        }}
                      />
                      {CONTINUE_LENGTH_OPTIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => onContinueLengthChange(option.value)}
                          className={
                            "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                            (continueLength === option.value
                              ? "text-ink"
                              : "bg-transparent text-muted hover:text-ink")
                          }
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Suggestion Tone
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Creativity level for Continue and Expand.
                      <br />
                      Precise stays close to the draft, Bold takes bigger swings.
                    </p>
                    <div className="relative isolate mt-3 flex overflow-hidden rounded border border-hairline bg-canvas">
                      <span
                        className="pointer-events-none absolute inset-y-0 left-0 bg-pale-blue transition-transform duration-200 ease-out"
                        style={{
                          width: `${100 / CONTINUE_TEMPERATURE_PRESETS.length}%`,
                          transform: `translateX(${Math.max(0, CONTINUE_TEMPERATURE_PRESETS.indexOf(continueTemperature)) * 100}%)`,
                        }}
                      />
                      {CONTINUE_TEMPERATURE_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onContinueTemperatureChange(preset)}
                          aria-label={`Set Continue tone to ${preset}`}
                          className={
                            "relative z-10 flex flex-1 items-center justify-center py-2 font-mono text-xs uppercase leading-none tracking-widest transition-colors " +
                            (continueTemperature === preset
                              ? "text-ink"
                              : "bg-transparent text-muted hover:text-ink")
                          }
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                        Auto Continue
                      </p>
                      <p className="mt-1 font-sans text-xs text-muted">
                        Automatically offer suggestions after a pause in typing.
                      </p>
                    </div>
                    <div className="pt-0.5">
                      <Toggle
                        checked={continueAuto}
                        onChange={onContinueAutoChange}
                        label="Toggle automatic Continue suggestions"
                      />
                    </div>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Auto Continue Delay
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      How long to pause before generating an automatic suggestion.
                    </p>
                    <div className="mt-3 flex items-center gap-3">
                      <input
                        type="range"
                        min={CONTINUE_IDLE_MIN_SECONDS}
                        max={CONTINUE_IDLE_MAX_SECONDS}
                        step={1}
                        value={continueIdleSeconds}
                        onChange={(event) =>
                          onContinueIdleSecondsChange(
                            Number(event.target.value),
                          )
                        }
                        aria-label="Auto Continue delay in seconds"
                        className="flex-1"
                        style={{ accentColor: "#1f6c9f" }}
                      />
                      <span className="w-10 text-right font-mono text-xs text-ink">
                        {continueIdleSeconds}s
                      </span>
                    </div>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Base Prompts
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      These instructions control how the AI writes text. You can
                      edit them to add your personalized rules for character voice, genre, or setting.
                    </p>
                    <div className="mt-3 space-y-2">
                      <BuiltinPromptEditor name="Continue" />
                      <BuiltinPromptEditor name="Expand" />
                    </div>
                  </div>
                </div>
              )}

              {/* ── Shortcuts ── */}
              {activeTab === "shortcuts" && (
                <div>
                  <div className="flex items-center justify-between gap-4">
                    <h2 className="font-serif text-xl font-bold text-ink">
                      Shortcuts
                    </h2>
                    <div className="flex items-center gap-2">
                      <div ref={resetMenuRef} className="relative">
                        <button
                          type="button"
                          aria-haspopup="menu"
                          aria-expanded={resetMenuOpen}
                          disabled={!hasCustomizedShortcuts}
                          onClick={() => setResetMenuOpen((current) => !current)}
                          className="flex items-center gap-1.5 rounded border border-hairline px-2.5 py-1.5 font-sans text-[10px] font-medium text-muted transition-colors hover:border-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowCounterClockwise size={12} weight="bold" />
                          Reset
                        </button>
                        {resetMenuOpen && hasCustomizedShortcuts && (
                          <div
                            role="menu"
                            aria-label="Reset shortcuts"
                            className="absolute right-0 top-full z-30 mt-1 min-w-[230px] overflow-hidden rounded-lg border border-hairline bg-white py-1 shadow-lg"
                          >
                            <p className="px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-muted">
                              Reset customized command
                            </p>
                            {customizedShortcutDefinitions.map((definition) => (
                              <button
                                key={definition.id}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onResetShortcut?.(definition.id);
                                  setResetMenuOpen(false);
                                }}
                                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left font-sans text-xs text-ink transition-colors hover:bg-hairline/50"
                              >
                                <span className="truncate">
                                  {definition.action}
                                </span>
                                <ShortcutKeys
                                  keys={shortcutKeysForDefinition(
                                    definition,
                                    shortcuts,
                                  )}
                                />
                              </button>
                            ))}
                            <div className="mt-1 border-t border-hairline pt-1">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onResetAllShortcuts?.();
                                  setResetMenuOpen(false);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left font-sans text-xs font-medium text-pale-red-text transition-colors hover:bg-pale-red/30"
                              >
                                <ArrowCounterClockwise
                                  size={12}
                                  weight="bold"
                                />
                                Reset all shortcuts
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-pressed={editingShortcuts}
                        onClick={toggleShortcutEditing}
                        className="rounded border border-hairline px-2.5 py-1.5 font-sans text-[10px] font-medium text-muted transition-colors hover:border-muted hover:text-ink"
                      >
                        {editingShortcuts ? "Done" : "Edit shortcuts"}
                      </button>
                    </div>
                  </div>
                  <p className="mt-3 font-sans text-xs text-muted">
                    Customize Lexicon and editor commands. Type / and math
                    triggers stay fixed; Escape always closes Settings.
                  </p>
                  {editingShortcuts && (
                    <p className="mt-2 font-sans text-[11px] text-pale-blue-text">
                      Click a shortcut to record a replacement. Press
                      Escape to cancel.
                    </p>
                  )}
                  <ShortcutSection
                    title="Lexicon shortcuts"
                    definitions={SHORTCUT_DEFINITIONS.filter(
                      (definition) =>
                        definition.customizable && definition.scope === "app",
                    )}
                    shortcuts={shortcuts}
                    editing={editingShortcuts}
                    recordingShortcutId={recordingShortcutId}
                    shortcutErrors={shortcutErrors}
                    onBeginRecording={beginShortcutRecording}
                    onCancelRecording={cancelShortcutRecording}
                    onShortcutKeyDown={handleShortcutKeyDown}
                    getHighlightClass={getHighlightClass}
                  />
                  <ShortcutSection
                    title="Editor shortcuts"
                    definitions={SHORTCUT_DEFINITIONS.filter(
                      (definition) =>
                        definition.customizable &&
                        definition.scope === "editor",
                    )}
                    shortcuts={shortcuts}
                    editing={editingShortcuts}
                    recordingShortcutId={recordingShortcutId}
                    shortcutErrors={shortcutErrors}
                    onBeginRecording={beginShortcutRecording}
                    onCancelRecording={cancelShortcutRecording}
                    onShortcutKeyDown={handleShortcutKeyDown}
                    getHighlightClass={getHighlightClass}
                  />
                  <ShortcutSection
                    title="Fixed triggers"
                    definitions={SHORTCUT_DEFINITIONS.filter(
                      (definition) => !definition.customizable,
                    )}
                    shortcuts={shortcuts}
                    editing={false}
                    recordingShortcutId={recordingShortcutId}
                    shortcutErrors={shortcutErrors}
                    onBeginRecording={beginShortcutRecording}
                    onCancelRecording={cancelShortcutRecording}
                    onShortcutKeyDown={handleShortcutKeyDown}
                    getHighlightClass={getHighlightClass}
                  />
                </div>
              )}

              {/* ── Browser Extensions ── */}
              {activeTab === "browser-extensions" && (
                <div className="space-y-4">
                  <h2 className="font-serif text-xl font-bold text-ink">
                    Browser Extensions
                  </h2>

                  <div
                    data-setting-key="browser-extensions"
                    className={`rounded-lg border border-hairline bg-canvas px-4 py-3.5 ${getHighlightClass("browser-extensions", { includeSpacing: false, includeRounded: false, includeBackground: false })}`}
                  >
                    <p className="font-sans text-xs leading-relaxed text-muted">
                      Use Lexicon in Chrome or Firefox with the browser
                      extension. The Lexicon window does not need to stay open,
                      but the app must keep running in the background.
                      Install it from the Chrome Web Store or Firefox Add-ons.
                    </p>
                    <div className="mt-4 border-t border-hairline pt-3.5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                            Firefox pairing
                          </p>
                          <p className="mt-1 font-sans text-xs leading-relaxed text-muted">
                            Generate a one-time code and enter it in the Firefox
                            extension popup. The code expires in 5 minutes and
                            works once. Pairing survives app restarts until you
                            revoke it.
                          </p>
                        </div>
                        <span
                          className={
                            "shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider " +
                            (extensionPaired
                              ? "bg-emerald-500/10 text-emerald-700"
                              : "bg-hairline text-muted")
                          }
                        >
                          {extensionPairingLoading
                            ? "Checking"
                            : extensionPaired
                              ? "Paired"
                              : "Not paired"}
                        </span>
                      </div>
                      {extensionPairingCode && (
                        <div className="mt-3 flex items-center justify-between gap-3 rounded border border-hairline bg-white px-3 py-2">
                          <code
                            data-testid="extension-pairing-code"
                            className="font-mono text-base font-semibold tracking-[0.2em] text-ink"
                          >
                            {extensionPairingCode}
                          </code>
                          <span className="font-sans text-[10px] text-muted">
                            One-time code
                          </span>
                        </div>
                      )}
                      {extensionPairingError && (
                        <p
                          role="alert"
                          className="mt-2 font-sans text-[11px] text-red-600"
                        >
                          {extensionPairingError}
                        </p>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleCreateExtensionPairingCode}
                          disabled={extensionPairingBusy}
                          className="flex flex-1 items-center justify-center gap-2 rounded border border-hairline bg-white py-2 font-sans text-xs font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40 disabled:cursor-wait disabled:opacity-60"
                        >
                          {extensionPairingBusy
                            ? "Working…"
                            : extensionPairingCode
                              ? "Generate new code"
                              : "Generate pairing code"}
                        </button>
                        {extensionPaired && (
                          <button
                            type="button"
                            onClick={handleRevokeExtensionPairing}
                            disabled={extensionPairingBusy}
                            className="flex flex-1 items-center justify-center gap-2 rounded border border-hairline bg-white py-2 font-sans text-xs font-medium text-red-600 transition-colors hover:border-red-300 hover:bg-red-50 disabled:cursor-wait disabled:opacity-60"
                          >
                            Revoke pairing
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {EXTENSION_STORES.map(({ label, url }) => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => openExternalUrl(url)}
                          className="flex flex-1 items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40"
                        >
                          {label}
                          <ArrowSquareOut size={14} className="text-muted" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* ── About & Feedback ── */}
              {activeTab === "about" && (
                <div
                  data-setting-key="about-section"
                  className={`space-y-4 ${getHighlightClass("about-section")}`}
                >
                  <h2 className="font-serif text-xl font-bold text-ink">
                    About &amp; Feedback
                  </h2>

                  <div className="rounded-lg border border-hairline bg-canvas px-4 py-3.5">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Updates
                    </p>
                    <p className="mt-1 font-sans text-xs text-muted">
                      Check for new releases and install them without returning
                      to GitHub.
                    </p>
                    <button
                      type="button"
                      onClick={onCheckForUpdates}
                      disabled={updateBusy}
                      className="mt-3 flex w-full items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted disabled:cursor-wait disabled:opacity-60"
                    >
                      <ArrowCounterClockwise
                        size={16}
                        weight="bold"
                        className={updateBusy ? "animate-spin" : ""}
                      />
                      {updateButtonLabel}
                    </button>
                    {updateState?.message && (
                      <p
                        className={
                          "mt-2 text-center font-sans text-[11px] " +
                          (updateState.status === "error"
                            ? "text-red-600"
                            : "text-muted")
                        }
                      >
                        {updateState.message}
                      </p>
                    )}
                    <div
                      data-setting-key="beta-releases"
                      className={`mt-4 flex items-start justify-between gap-4 border-t border-hairline pt-3.5 ${getHighlightClass("beta-releases")}`}
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                          Beta Releases
                        </p>
                        <p className="mt-1 font-sans text-xs text-muted">
                          Receive pre-release builds before they ship to
                          everyone. You may encounter rough edges. Switch back
                          any time; updates only move forward, so you stay on
                          beta until the next stable release is newer.
                        </p>
                      </div>
                      <div className="shrink-0 pt-0.5">
                        <Toggle
                          checked={betaOptIn}
                          onChange={onBetaOptInChange}
                          label="Toggle beta releases"
                        />
                      </div>
                    </div>

                    <div
                      data-setting-key="rollback-version"
                      className={`mt-4 border-t border-hairline pt-3.5 ${getHighlightClass("rollback-version")}`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                            Previous Releases & Rollback
                          </p>
                          <p className="mt-1 font-sans text-xs text-muted">
                            Encountered an issue with the latest release? Quickly view or download previous Lexicon release packages from GitHub.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowRollback(!showRollback)}
                          className="flex items-center gap-1.5 shrink-0 rounded border border-hairline bg-white px-2.5 py-1.5 font-sans text-xs font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40 focus-visible:ring-1 focus-visible:ring-ink"
                          aria-label="Toggle previous release versions list"
                        >
                          <ClockCounterClockwise size={14} weight="bold" />
                          <span>{showRollback ? "Hide Versions" : "View Versions"}</span>
                          <CaretDown
                            size={12}
                            weight="bold"
                            className={`transition-transform duration-200 ${showRollback ? "rotate-180" : ""}`}
                          />
                        </button>
                      </div>

                      {showRollback && (
                        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-hairline bg-white p-3">
                          <p className="font-sans text-[11px] font-medium text-muted">
                            Select a previous release to view assets or download installers:
                          </p>
                          {releasesLoading ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-xs text-muted">
                              <CircleNotch size={15} className="animate-spin text-ink" />
                              <span>Fetching releases from GitHub…</span>
                            </div>
                          ) : releasesError || githubReleases.length === 0 ? (
                            <div className="flex flex-col gap-2 py-2">
                              <p className="font-sans text-xs text-muted">
                                Could not load release history dynamically. Browse releases directly on GitHub:
                              </p>
                              <button
                                type="button"
                                onClick={() => openExternalUrl("https://github.com/AashishH15/Lexicon/releases")}
                                className="flex items-center justify-center gap-1.5 rounded border border-hairline bg-canvas py-2 font-sans text-xs font-medium text-ink transition-colors hover:bg-hairline/50"
                              >
                                <GithubLogo size={14} weight="bold" />
                                <span>Browse Releases on GitHub</span>
                                <ArrowSquareOut size={12} className="text-muted" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1.5">
                              {githubReleases.map((rel) => {
                                const releaseTitle = getReleaseTitle(rel);
                                return (
                                  <button
                                    key={rel.id || rel.tag_name}
                                    type="button"
                                    onClick={() =>
                                      openExternalUrl(
                                        safeReleaseUrl(rel.html_url, rel.tag_name)
                                      )
                                    }
                                    className="flex items-center justify-between gap-3 rounded border border-hairline/60 bg-canvas px-3 py-2 text-left font-sans text-xs transition-colors hover:border-muted hover:bg-hairline/50"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="font-semibold text-ink">
                                          {rel.tag_name}
                                        </span>
                                        {rel.prerelease && (
                                          <span className="rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-600">
                                            Pre-release
                                          </span>
                                        )}
                                      </div>
                                      {releaseTitle && (
                                        <p className="truncate text-[11px] text-muted">
                                          — {releaseTitle}
                                        </p>
                                      )}
                                    </div>
                                    <ArrowSquareOut
                                      size={13}
                                      className="text-muted shrink-0"
                                    />
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() =>
                                  openExternalUrl(
                                    "https://github.com/AashishH15/Lexicon/releases"
                                  )
                                }
                                className="mt-1 flex items-center justify-center gap-1.5 font-sans text-xs font-medium text-pale-blue-text hover:underline"
                              >
                                <span>View all releases on GitHub</span>
                                <ArrowSquareOut size={12} />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg border border-hairline bg-canvas px-4 py-3.5">
                    <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
                      Links
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        openExternalUrl("https://lexicon-writer.pages.dev/")
                      }
                      className="mt-2.5 flex w-full items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40"
                    >
                      <LexiconLogo size={16} />
                      Visit the Lexicon website
                    </button>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(GITHUB_URL)}
                      className="mt-2 flex w-full items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40"
                    >
                      <GithubLogo size={16} weight="bold" />
                      View source on GitHub
                    </button>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(DISCORD_URL)}
                      className="mt-2 flex w-full items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40"
                    >
                      <DiscordLogo size={16} weight="bold" />
                      Join the Discord community
                    </button>
                    <div
                      data-setting-key="feedback-link"
                      className={`mt-1.5 ${getHighlightClass("feedback-link")}`}
                    >
                      <button
                        type="button"
                        onClick={() => openExternalUrl(ISSUES_CHOOSE_URL)}
                        className={
                          betaOptIn
                            ? "flex w-full items-center justify-center gap-2 rounded-md border border-[#DDD6FE] bg-[#F5F3FF] py-2 font-sans text-xs font-semibold text-[#6D28D9] shadow-sm transition-colors hover:border-[#C4B5FD] hover:bg-[#EDE9FE]"
                            : "flex w-full items-center justify-center gap-2 rounded border border-hairline bg-white py-2.5 font-sans text-sm font-medium text-ink transition-colors hover:border-muted hover:bg-hairline/40"
                        }
                      >
                        <PaperPlaneTilt
                          size={betaOptIn ? 14 : 16}
                          weight="bold"
                          className={betaOptIn ? "text-[#6D28D9]" : ""}
                        />
                        <span>Send feedback or report an issue</span>
                        {betaOptIn && (
                          <span className="ml-1 rounded bg-[#DDD6FE] px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-[#5B21B6]">
                            Beta Tester
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-hairline bg-canvas px-4 py-3.5">
                    <div className="flex items-start gap-3">
                      <ShieldCheck
                        size={18}
                        weight="bold"
                        className="mt-0.5 shrink-0 text-pale-blue-text"
                      />
                      <div>
                        <p className="font-sans text-sm font-semibold text-ink">
                          Local by default
                        </p>
                        <p className="mt-0.5 font-sans text-xs leading-relaxed text-muted">
                          Your writing stays on your device when using
                          Lexicon&apos;s built-in proofreading and local AI
                          features. The browser extension sends page text to
                          the Lexicon app on this computer; a configured
                          external AI or proofreading server may then receive
                          relevant text. Network access may also be used for
                          model updates.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* ── Hardware ── */}
              {activeTab === "hardware" && (
                <div
                  data-setting-key="hardware-section"
                  className={getHighlightClass("hardware-section")}
                >
                  <HardwareTab />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ShortcutSection({
  title,
  definitions,
  shortcuts,
  editing,
  recordingShortcutId,
  shortcutErrors,
  onBeginRecording,
  onCancelRecording,
  onShortcutKeyDown,
  getHighlightClass,
}) {
  return (
    <section className="mt-6">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted">
        {title}
      </p>
      <div className="mt-1.5">
        {definitions.map((definition) => {
          const key = `shortcut-${definition.id}`;
          const keys = shortcutKeysForDefinition(definition, shortcuts);
          const isRecording = recordingShortcutId === definition.id;
          const error = shortcutErrors[definition.id];
          const canEdit = editing && definition.customizable;
          return (
            <div
              key={definition.id}
              data-setting-key={key}
              className={
                "border-b border-hairline py-2.5 last:border-b-0 " +
                getHighlightClass(key)
              }
            >
              <div className="flex items-center justify-between gap-4">
                <span className="min-w-0 font-mono text-xs text-ink">
                  {definition.action}
                </span>
                {canEdit ? (
                  <button
                    type="button"
                    aria-pressed={isRecording}
                    aria-label={
                      isRecording
                        ? `Recording ${definition.action} shortcut. Press Escape to cancel.`
                        : `Edit ${definition.action} shortcut`
                    }
                    onClick={() =>
                      isRecording
                        ? onCancelRecording(definition.id)
                        : onBeginRecording(definition.id)
                    }
                    onKeyDown={(event) =>
                      isRecording && onShortcutKeyDown(event, definition)
                    }
                    className={
                      "flex shrink-0 items-center rounded-md border px-1.5 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink " +
                      (isRecording
                        ? "border-pale-blue-text bg-pale-blue/20 text-pale-blue-text"
                        : "border-transparent hover:border-hairline hover:bg-canvas")
                    }
                  >
                    {isRecording ? (
                      <span className="px-1 font-sans text-[10px] font-medium">
                        Press keys…
                      </span>
                    ) : (
                      <ShortcutKeys keys={keys} />
                    )}
                  </button>
                ) : (
                  <ShortcutKeys keys={keys} />
                )}
              </div>
              {isRecording && !error && (
                <p className="mt-1.5 font-sans text-[10px] text-muted">
                  Press a combination with Ctrl/⌘, Alt, or Shift.
                </p>
              )}
              {error && (
                <p
                  role="alert"
                  className="mt-1.5 font-sans text-[10px] text-pale-red-text"
                >
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ShortcutKeys({ keys }) {
  return (
    <span className="flex items-center gap-1">
      {keys.map((keyStr, i) => (
        <span key={`${keyStr}-${i}`} className="flex items-center gap-1">
          {i > 0 && (
            <span className="text-[10px] text-muted" aria-hidden="true">
              +
            </span>
          )}
          <kbd className="lex-kbd">{keyStr}</kbd>
        </span>
      ))}
    </span>
  );
}
