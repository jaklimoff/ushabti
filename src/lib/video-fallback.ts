/*
 * A player the browser cannot feed is a black box with a play button that
 * does nothing. A Mac's screen recording in HEVC plays in Safari and nowhere
 * else, so a player that cannot play says so and hands over the file instead.
 * The page and the description box both draw a player, and both ask this, so
 * the words read one way.
 *
 * A file whose metadata loads with no picture counts as unplayable too: that
 * is how a browser that reads the container but not the codec answers.
 */

/** The words that stand where the player was. */
export function unplayableWords(name: string): string {
  return `This browser cannot play ${name}.`;
}

function fallback(video: HTMLVideoElement, src: string, name: string): HTMLElement {
  const box = document.createElement("span");
  box.className = "video-unplayable";
  box.setAttribute("data-testid", "video-unplayable");
  box.append(unplayableWords(name), " ");
  const link = document.createElement("a");
  link.href = src;
  link.setAttribute("download", name);
  link.textContent = `Download ${name}`;
  box.append(link);
  video.replaceWith(box);
  return box;
}

/** Puts the download link in the player's place once the browser gives up on it. */
export function watchVideo(video: HTMLVideoElement): void {
  if (video.dataset.watched) return;
  video.dataset.watched = "true";
  const src = video.getAttribute("src") ?? "";
  const name = video.title || "the video";
  let done = false;
  const give = () => {
    if (done || !video.parentNode) return;
    done = true;
    fallback(video, src, name);
  };
  const check = () => {
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth === 0) give();
  };
  video.addEventListener("error", give);
  video.addEventListener("loadedmetadata", check);
  if (video.error) give();
  else check();
}
