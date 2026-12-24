#import "SelfTest.h"

#import <objc/runtime.h>

static NSURL *folder;
static Browser *browser;
static NSMutableString *report;

static void OnMain(void (^work)(void)) {
  dispatch_sync(dispatch_get_main_queue(), work);
}

static void Check(NSString *name, BOOL ok, id detail) {
  [report appendFormat:@"%@\t%@\t%@\n", ok ? @"ok" : @"FAIL", name,
                       [[detail description] stringByReplacingOccurrencesOfString:@"\n" withString:@" "] ?: @""];
  [report writeToURL:[folder URLByAppendingPathComponent:@"result.txt"] atomically:YES encoding:NSUTF8StringEncoding error:nil];
}

/// Waits up to 20 seconds for a condition that is evaluated on the main queue.
static BOOL Until(BOOL (^condition)(void)) {
  for (int i = 0; i < 200; i++) {
    __block BOOL done;
    OnMain(^{
      done = condition();
    });
    if (done) {
      return YES;
    }
    usleep(100000);
  }
  return NO;
}

static id Script(WKWebView *page, NSString *body) {
  __block id result;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  OnMain(^{
    [page callAsyncJavaScript:body
                    arguments:nil
                      inFrame:nil
               inContentWorld:WKContentWorld.pageWorld
            completionHandler:^(id value, NSError *error) {
              result = error == nil ? value : [NSString stringWithFormat:@"error: %@", error.userInfo];
              dispatch_semaphore_signal(done);
            }];
  });
  if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC)) != 0) {
    return @"error: no answer";
  }
  return result;
}

static void SavePicture(WKWebView *page, NSString *name) {
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  OnMain(^{
    [page takeSnapshotWithConfiguration:nil
                      completionHandler:^(NSImage *image, NSError *error) {
                        NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:image.TIFFRepresentation];
                        [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
                            writeToURL:[folder URLByAppendingPathComponent:name]
                            atomically:YES];
                        dispatch_semaphore_signal(done);
                      }];
  });
  dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC));
}

static NSButton *ButtonIn(NSView *view, NSString *title) {
  if ([view isKindOfClass:NSButton.class] && [((NSButton *)view).title isEqualToString:title]) {
    return (NSButton *)view;
  }
  for (NSView *child in view.subviews) {
    NSButton *found = ButtonIn(child, title);
    if (found != nil) {
      return found;
    }
  }
  return nil;
}

static BOOL Press(NSString *key) {
  return Until(^BOOL {
    NSButton *button = ButtonIn(browser.window.attachedSheet.contentView, NSLocalizedString(key, nil));
    [button performClick:nil];
    return button != nil;
  });
}

static NSURL *chosen;

/// The panels belong to another process and take clicks only from a person. The test ends them itself and gives the
/// file that somebody would have chosen.
static BOOL Choose(Class kind, NSURL *file) {
  BOOL found = Until(^BOOL {
    NSWindow *panel = browser.window.attachedSheet;
    if (![panel isKindOfClass:kind]) {
      return NO;
    }
    chosen = file;
    class_replaceMethod(object_getClass(panel), @selector(URL), imp_implementationWithBlock(^(id __unused self) {
                          return chosen;
                        }), "@@:");
    class_replaceMethod(object_getClass(panel), @selector(URLs), imp_implementationWithBlock(^(id __unused self) {
                          return @[ chosen ];
                        }), "@@:");
    return YES;
  });
  if (found) {
    sleep(1);
    OnMain(^{
      [browser.window endSheet:browser.window.attachedSheet returnCode:NSModalResponseOK];
    });
  }
  return found;
}

static WKWebView *Detached(void) {
  for (NSWindow *window in NSApp.windows) {
    if (window != browser.window && window.visible && [window.contentView isKindOfClass:WKWebView.class]) {
      return (WKWebView *)window.contentView;
    }
  }
  return nil;
}

static BOOL Loaded(void) {
  return Until(^BOOL {
           return !browser.page.loading && browser.page.URL != nil;
         }) &&
         [Script(browser.page, @"for (let i = 0; i < 100 && !document.querySelector('#root button'); i++)"
                               @"  await new Promise((r) => setTimeout(r, 100));"
                               @"await new Promise((r) => setTimeout(r, 1500));"
                               @"return !!document.querySelector('#root button');") isEqual:@YES];
}

/// A file drag from the Finder, as far as AppKit shows it to the view.
@interface FileDrag : NSObject <NSDraggingInfo>
@property(nonatomic) NSPasteboard *board;
@property(nonatomic) NSWindow *window;
@end

@implementation FileDrag
@synthesize draggingFormation, animatesToDestination, numberOfValidItemsForDrop;
- (NSWindow *)draggingDestinationWindow {
  return _window;
}
- (NSDragOperation)draggingSourceOperationMask {
  return NSDragOperationCopy;
}
- (NSPoint)draggingLocation {
  return NSMakePoint(NSMidX(_window.contentView.bounds), NSMidY(_window.contentView.bounds));
}
- (NSPoint)draggedImageLocation {
  return self.draggingLocation;
}
- (NSImage *)draggedImage {
  return nil;
}
- (NSPasteboard *)draggingPasteboard {
  return _board;
}
- (id)draggingSource {
  return nil;
}
- (NSInteger)draggingSequenceNumber {
  return 7;
}
- (void)slideDraggedImageTo:(NSPoint)point {
}
- (NSArray<NSString *> *)namesOfPromisedFilesDroppedAtDestination:(NSURL *)destination {
  return nil;
}
- (NSSpringLoadingHighlight)springLoadingHighlight {
  return NSSpringLoadingHighlightNone;
}
- (void)resetSpringLoading {
}
- (void)enumerateDraggingItemsWithOptions:(NSDraggingItemEnumerationOptions)options
                                  forView:(NSView *)view
                                  classes:(NSArray<Class> *)classes
                            searchOptions:(NSDictionary<NSPasteboardReadingOptionKey, id> *)search
                               usingBlock:(void (^)(NSDraggingItem *, NSInteger, BOOL *))block {
}
@end

static NSString *const kEngine =
    @"const run = (id, depth) => new Promise((resolve, reject) => {"
    @"  const socket = new WebSocket(`ws://${location.host}/api/engines/${id}/session`); let last;"
    @"  socket.onerror = () => reject(new Error('socket')); setTimeout(() => reject(new Error('late')), 40000);"
    @"  socket.onopen = () => socket.send(JSON.stringify({ type: 'analyse', id: 1, moves: ['e2e4'], depth }));"
    @"  socket.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'error') reject(new Error(m.message));"
    @"    if (m.type === 'done') { socket.close(); resolve(JSON.stringify(last)); } else last = m; }; });";

static void Tests(void) {
  WKWebView *page = browser.page;
  Check(@"page loads", Loaded(), page.URL);
  Script(page, @"const headers = { 'content-type': 'application/json' };"
               @"await fetch('/api/settings/tour', { method: 'PUT', headers, body: '\"seen\"' });");
  OnMain(^{
    [browser reloadPage:nil];
  });
  sleep(1);
  Check(@"reload", Loaded(), nil);
  SavePicture(page, @"start.png");

  id sources = Script(page, @"const get = async (p) => (await fetch('/api/' + p)).json();"
                            @"return JSON.stringify([(await get('engines')).map((e) => e.name), await get('sources')]);");
  Check(@"engines and databases", [sources containsString:@"Stockfish"] && [sources containsString:@"broadcasts"], sources);
  NSString *stockfish = Script(page, [kEngine stringByAppendingString:@"return run('stockfish', 14);"]);
  Check(@"stockfish", [stockfish containsString:@"\"pv\""], stockfish);
  NSString *maia = Script(page, [kEngine stringByAppendingString:@"return run('maia-1500');"]);
  Check(@"maia", [maia containsString:@"percent"], [maia substringToIndex:MIN(maia.length, 300)]);
  NSString *maia3 = Script(page, [kEngine stringByAppendingString:@"return run('maia3-79m');"]);
  Check(@"maia 3", [maia3 containsString:@"percent"], [maia3 substringToIndex:MIN(maia3.length, 300)]);

  Script(page, @"await navigator.clipboard.writeText('e4 e5');");
  __block NSString *copied;
  OnMain(^{
    copied = [NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString];
  });
  Check(@"clipboard", [copied isEqualToString:@"e4 e5"], copied);

  Script(page, @"setTimeout(() => { window.answer = confirm('Sure?'); }, 0);");
  BOOL pressed = Press(@"dialog.ok");
  Check(@"confirm", pressed && [Script(page, @"return window.answer;") isEqual:@YES], nil);
  Script(page, @"setTimeout(() => { alert('Hello'); window.answer = 'closed'; }, 0);");
  pressed = Until(^BOOL {
    NSButton *ok = ButtonIn(browser.window.attachedSheet.contentView, @"OK");
    [ok performClick:nil];
    return ok != nil;
  });
  Check(@"alert", pressed && [Script(page, @"return window.answer;") isEqual:@"closed"], nil);

  // A download whose data the page frees at once after the start.
  Script(page, @"const url = URL.createObjectURL(new Blob(['[Event \"Test\"]\\n\\n1. e4 *\\n'], { type: 'application/x-chess-pgn' }));"
               @"Object.assign(document.createElement('a'), { href: url, download: 'export.pgn' }).click();"
               @"setTimeout(() => URL.revokeObjectURL(url), 2000);");
  sleep(4);
  NSURL *saved = [folder URLByAppendingPathComponent:@"export.pgn"];
  BOOL panel = Choose(NSSavePanel.class, saved);
  BOOL stored = Until(^BOOL {
    return [NSFileManager.defaultManager fileExistsAtPath:saved.path];
  });
  Check(@"download", panel && stored, [NSString stringWithContentsOfURL:saved encoding:NSUTF8StringEncoding error:nil]);

  // A PGN file dropped on the window opens the import dialog.
  NSURL *pgn = [folder URLByAppendingPathComponent:@"dropped.pgn"];
  [@"[Event \"Drop\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"1-0\"]\n\n1. e4 e5 2. Nf3 1-0\n" writeToURL:pgn
                                                                                                    atomically:YES
                                                                                                      encoding:NSUTF8StringEncoding
                                                                                                         error:nil];
  FileDrag *drag = [[FileDrag alloc] init];
  OnMain(^{
    drag.window = browser.window;
    drag.board = [NSPasteboard pasteboardWithName:@"lucena-selftest"];
    [drag.board clearContents];
    [drag.board writeObjects:@[ pgn ]];
    [page draggingEntered:drag];
  });
  usleep(500000);
  OnMain(^{
    [page draggingUpdated:drag];
  });
  usleep(500000);
  OnMain(^{
    if ([page prepareForDragOperation:drag]) {
      [page performDragOperation:drag];
    }
  });
  id dropped = Script(page, @"for (let i = 0; i < 50 && !document.querySelector('[role=dialog]'); i++)"
                            @"  await new Promise((r) => setTimeout(r, 100));"
                            @"await new Promise((r) => setTimeout(r, 1000));"
                            @"return document.querySelector('[role=dialog]')?.textContent ?? 'no dialog';");
  Check(@"drop a file", [dropped containsString:@"dropped.pgn"], dropped);
  SavePicture(page, @"import.png");

  // The file dialog.
  Script(page, @"window.picked = null; const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });"
               @"input.onchange = async () => { window.picked = input.files[0].name + ':' + (await input.files[0].text()).length; };"
               @"window.keep = input; input.click();");
  panel = Choose(NSOpenPanel.class, pgn);
  id picked = Script(page, @"for (let i = 0; i < 50 && !window.picked; i++) await new Promise((r) => setTimeout(r, 100));"
                           @"return window.picked;");
  Check(@"file dialog opens", panel, nil);
  Check(@"file dialog returns a file", [picked isKindOfClass:NSString.class] && [picked hasPrefix:@"dropped.pgn:"], picked);

  // Detached windows, with the button of the real page.
  OnMain(^{
    [browser reloadPage:nil];
  });
  sleep(1);
  Loaded();
  id clicked = Script(page, @"const label = (l) => [...document.querySelectorAll('button')].find((b) => l.includes(b.getAttribute('aria-label')));"
                            @"const nav = document.querySelector('nav button'); nav?.click();"
                            @"await new Promise((r) => setTimeout(r, 2000));"
                            @"const b = label(['Open in its own window', 'In eigenem Fenster öffnen']); b?.click(); return b?.title ?? "
                            @"[...document.querySelectorAll('button')].map((x) => x.getAttribute('aria-label') ?? x.textContent).join('|');");
  __block WKWebView *child;
  BOOL opened = Until(^BOOL {
    child = Detached();
    return child != nil;
  });
  sleep(3);
  __block NSString *title;
  OnMain(^{
    title = child.window.title;
  });
  Check(@"detach a window", opened, [NSString stringWithFormat:@"%@ -> %@", clicked, title]);
  if (opened) {
    id content = Script(child, @"return document.body.innerText.length + ' ' + !!window.opener + ' ' + document.styleSheets.length;");
    Check(@"detached window has content", ![content hasPrefix:@"0 "] && ![content hasPrefix:@"error"], content);
    SavePicture(child, @"detached.png");
    SavePicture(page, @"workspace.png");
    Script(page, @"window.focus();");
    Check(@"focus returns to the main window", Until(^BOOL {
            return browser.window.keyWindow;
          }),
          nil);
    // Survives a reload without a click.
    OnMain(^{
      [browser reloadPage:nil];
    });
    sleep(1);
    Loaded();
    BOOL back = Until(^BOOL {
      WKWebView *now = Detached();
      BOOL other = now != nil && now != child;
      if (other) {
        child = now;
      }
      return other;
    });
    Check(@"detached window returns after a reload", back, nil);
    sleep(2);
    OnMain(^{
      [child.window performClose:nil];
    });
    Check(@"closing it", Until(^BOOL {
            return Detached() == nil;
          }),
          nil);
    sleep(1);
    SavePicture(page, @"attached.png");
  }

  // Foreign addresses: scripts cannot leave the app, links open the browser.
  Script(page, @"setTimeout(() => { location.href = 'http://example.invalid/'; }, 0);");
  sleep(2);
  Check(@"no foreign page", [Script(page, @"return location.hostname;") isEqual:@"127.0.0.1"], page.URL);
  Script(page, @"Object.assign(document.createElement('a'), { href: 'http://example.invalid/', target: '_blank' }).click();");
  Check(@"web links open the browser", Until(^BOOL {
          return [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.apple.Safari"].count > 0;
        }),
        nil);

  __block double zoom;
  OnMain(^{
    [browser zoomIn:nil];
    zoom = page.pageZoom;
    [browser actualSize:nil];
  });
  Check(@"zoom", zoom > 1.05 && page.pageZoom == 1, @(zoom));

  // The server dies, the user starts it again.
  NSURL *before = page.URL;
  NSString *parent = [NSString stringWithFormat:@"%d", NSProcessInfo.processInfo.processIdentifier];
  [[NSTask launchedTaskWithExecutableURL:[NSURL fileURLWithPath:@"/usr/bin/pkill"]
                               arguments:@[ @"-9", @"-P", parent, @"lucena-server" ]
                                   error:nil
                      terminationHandler:nil] waitUntilExit];
  pressed = Until(^BOOL {
    NSButton *button = ButtonIn(NSApp.modalWindow.contentView, NSLocalizedString(@"server.restart", nil));
    [button performClick:nil];
    return button != nil;
  });
  sleep(3);
  Check(@"restart after a crash of the server", pressed && Loaded() && ![page.URL isEqual:before], page.URL);

  // A page that objects, like during an import.
  Script(page, @"window.block = (e) => e.preventDefault(); window.addEventListener('beforeunload', window.block);");
  __block NSNumber *allowed;
  OnMain(^{
    [browser leave:^(BOOL answer) {
      allowed = @(answer);
    }];
  });
  pressed = Press(@"leave.stay");
  Check(@"an import can keep the app open", pressed && Until(^BOOL {
          return [allowed isEqual:@NO];
        }),
        allowed);
  Script(page, @"window.removeEventListener('beforeunload', window.block);");
  // Changed right before the end: the page has to store the turned board while the app quits.
  Script(page, @"document.querySelector('nav button')?.click(); await new Promise((r) => setTimeout(r, 2000));"
               @"window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));");
  Check(@"finished", YES, nil);
}

void RunSelfTest(Browser *with, Server *server) {
  NSString *path = NSProcessInfo.processInfo.environment[@"LUCENA_SELFTEST"];
  if (path == nil) {
    return;
  }
  browser = with;
  folder = [NSURL fileURLWithPath:path isDirectory:YES];
  report = [NSMutableString string];
  [NSFileManager.defaultManager createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:nil];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    Tests();
    if (NSProcessInfo.processInfo.environment[@"LUCENA_SELFTEST_STAY"] == nil) {
      [NSApp performSelectorOnMainThread:@selector(terminate:) withObject:nil waitUntilDone:NO];
    }
  });
}
