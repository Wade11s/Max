import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Shell } from "./src/shell";
import "./src/ui/fonts";

mount(() => (
  <Window
    id="main"
    title="Max Reader"
    defaultSize={{ width: 1440, height: 900 }}
    minSize={{ width: 960, height: 600 }}
    defaultPosition="center"
    titleBar={{ style: "hidden", height: 38 }}
  >
    <Shell />
  </Window>
));
