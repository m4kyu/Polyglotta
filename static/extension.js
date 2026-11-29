const challenge = location.hash.slice(1);
const approve = document.querySelector("#approve");
const statusText = document.querySelector("#status");
async function refresh() {
  if (document.querySelector("input").value) return;
  approve.disabled = true;
  try {
    if (!/^[0-9a-f]{64}$/.test(challenge)) throw Error("Start a connection from the extension.");
    const response = await fetch("/api/auth/me");
    if (!response.ok) throw Error("Sign in to Polyglotta, then return to this tab.");
    statusText.textContent = "Signed in as " + (await response.json()).username;
    approve.disabled = false;
  } catch (error) { statusText.textContent = error.message; }
}
approve.onclick = async () => {
  approve.disabled = true;
  try {
    const res = await fetch("/api/extension/approve", {method: "POST",
      headers: {"Content-Type": "application/json"}, body: JSON.stringify({challenge})});
    if (!res.ok) throw Error("Approval failed. Refresh to check your account.");
    document.querySelector("label").hidden = false;
    const input = document.querySelector("input");
    input.value = (await res.json()).code;
    input.select();
  } catch (error) { statusText.textContent = error.message; }
};
window.addEventListener("focus", refresh);
refresh();
