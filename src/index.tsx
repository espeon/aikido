/* @refresh reload */
import { render } from "solid-js/web";
import { HashRouter, Route } from "@solidjs/router";
import "./app.css";
import App from "./App";
import Home from "./routes/index";
import InstanceDetail from "./routes/instance/[id]";
import ModBrowser from "./routes/mods";

render(
  () => (
    <HashRouter root={App}>
      <Route path="/" component={Home} />
      <Route path="/instance/:id" component={InstanceDetail} />
      <Route path="/mods" component={ModBrowser} />
      <Route path="*all" component={Home} />
    </HashRouter>
  ),
  document.getElementById("root") as HTMLElement,
);
