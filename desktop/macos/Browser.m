#import "Browser.h"

static NSString *const kZoom = @"zoom";
static NSString *const kFocus = @"focus";

/// WebKit ignores window.focus() between windows of an app; the page uses it to come back from a detached window.
static NSString *const kFocusScript = @"(() => { const focus = window.focus.bind(window);"
                                      @"window.focus = () => { focus(); webkit.messageHandlers.focus.postMessage(null); }; })()";

/// Runs what a browser does before it closes a tab, and waits until the requests of that moment have arrived.
static NSString *const kLeaveScript =
    @"const sent = [], real = window.fetch;"
    @"window.fetch = (...a) => { const p = real(...a); sent.push(p); return p; };"
    @"let allowed;"
    @"try { allowed = window.dispatchEvent(new Event('beforeunload', { cancelable: true })); } finally { window.fetch = real; }"
    @"await Promise.race([Promise.allSettled(sent), new Promise((r) => setTimeout(r, 3000))]);"
    @"return allowed;";

@interface Browser () <WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, NSWindowDelegate>
@end

@implementation Browser {
  NSURL *_address;
  NSMutableSet<NSWindow *> *_detached;
  NSMapTable<WKDownload *, NSURL *> *_downloads;
}

- (instancetype)init {
  self = [super init];
  if (self != nil) {
    _detached = [NSMutableSet set];
    _downloads = [NSMapTable strongToStrongObjectsMapTable];

    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    // The server keeps all data; its port changes with every start.
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    // Detached windows of the last session come back without a click.
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = YES;
    configuration.preferences.fraudulentWebsiteWarningEnabled = NO;
    [configuration.userContentController addScriptMessageHandler:self name:kFocus];
    [configuration.userContentController addUserScript:[[WKUserScript alloc] initWithSource:kFocusScript
                                                                              injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                                           forMainFrameOnly:YES]];
    NSRect frame = NSMakeRect(0, 0, 1440, 900);
    _window = [self windowWithFrame:frame configuration:configuration];
    _window.title = @"Lucena Trainer";
    _window.contentMinSize = NSMakeSize(720, 480);
    [_window center];
    _window.frameAutosaveName = @"main";
    _page = (WKWebView *)_window.contentView;
  }
  return self;
}

- (NSWindow *)windowWithFrame:(NSRect)frame configuration:(WKWebViewConfiguration *)configuration {
  WKWebView *view = [[WKWebView alloc] initWithFrame:frame configuration:configuration];
  view.navigationDelegate = self;
  view.UIDelegate = self;
  view.pageZoom = [self zoom];
  // The colour of the page's frame, so that nothing flashes while it loads.
  NSColor *wine = [NSColor colorWithSRGBRed:0x59 / 255.0 green:0 blue:0x0A / 255.0 alpha:1];
  view.underPageBackgroundColor = wine;
  [view addObserver:self forKeyPath:@"title" options:0 context:NULL];
  NSWindowStyleMask style =
      NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable;
  NSWindow *window = [[NSWindow alloc] initWithContentRect:frame styleMask:style backing:NSBackingStoreBuffered defer:NO];
  window.releasedWhenClosed = NO;
  window.restorable = NO;
  window.tabbingMode = NSWindowTabbingModeDisallowed;
  window.backgroundColor = wine;
  window.contentView = view;
  window.delegate = self;
  [window makeFirstResponder:view];
  return window;
}

- (void)observeValueForKeyPath:(NSString *)path ofObject:(WKWebView *)view change:(NSDictionary *)change context:(void *)context {
  if (view.title.length > 0) {
    view.window.title = view.title;
  }
}

#pragma mark Loading and closing

- (void)open:(NSURL *)address {
  _address = address;
  [_page loadRequest:[NSURLRequest requestWithURL:address]];
}

- (void)leave:(void (^)(BOOL))answer {
  if (_address == nil || _page.loading) {
    answer(YES);
    return;
  }
  __block BOOL answered = NO;
  void (^once)(BOOL) = ^(BOOL allowed) {
    if (!answered) {
      answered = YES;
      answer(allowed);
    }
  };
  // A page that hangs must not keep the app open.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
    once(YES);
  });
  [_page callAsyncJavaScript:kLeaveScript
                   arguments:nil
                     inFrame:nil
              inContentWorld:WKContentWorld.pageWorld
           completionHandler:^(id allowed, NSError *error) {
             if (answered || error != nil || ![allowed isEqual:@NO]) {
               once(YES);
               return;
             }
             // The user decides now, however long that takes.
             answered = YES;
             NSAlert *alert = [[NSAlert alloc] init];
             alert.messageText = NSLocalizedString(@"leave.title", nil);
             alert.informativeText = NSLocalizedString(@"leave.text", nil);
             [alert addButtonWithTitle:NSLocalizedString(@"leave.stay", nil)];
             [alert addButtonWithTitle:NSLocalizedString(@"leave.go", nil)].hasDestructiveAction = YES;
             [alert beginSheetModalForWindow:self->_window
                           completionHandler:^(NSModalResponse response) {
                             answer(response == NSAlertSecondButtonReturn);
                           }];
           }];
}

- (BOOL)windowShouldClose:(NSWindow *)window {
  if (window == _window) {
    // The detached windows live from the main page, so closing it ends the program.
    [NSApp terminate:nil];
    return NO;
  }
  // Closed through the page, which then puts the panels back into the main window.
  [(WKWebView *)window.contentView evaluateJavaScript:@"window.close()" completionHandler:nil];
  return NO;
}

- (void)webViewDidClose:(WKWebView *)view {
  NSWindow *window = view.window;
  if (window == nil || window == _window) {
    return;
  }
  [view removeObserver:self forKeyPath:@"title"];
  view.navigationDelegate = nil;
  view.UIDelegate = nil;
  window.delegate = nil;
  [window close];
  [_detached removeObject:window];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
  if (view == _page) {
    [self open:_address];
  } else {
    [self webViewDidClose:view];
  }
}

#pragma mark Menu

- (IBAction)reloadPage:(id)sender {
  if (_address == nil) {
    return;
  }
  [self leave:^(BOOL allowed) {
    if (allowed) {
      [self open:self->_address];
    }
  }];
}

- (double)zoom {
  double zoom = [NSUserDefaults.standardUserDefaults doubleForKey:kZoom];
  return zoom >= 0.5 && zoom <= 3 ? zoom : 1;
}

- (void)setZoom:(double)zoom {
  [NSUserDefaults.standardUserDefaults setDouble:MIN(MAX(zoom, 0.5), 3) forKey:kZoom];
  _page.pageZoom = [self zoom];
  for (NSWindow *window in _detached) {
    ((WKWebView *)window.contentView).pageZoom = [self zoom];
  }
}

- (IBAction)zoomIn:(id)sender {
  [self setZoom:[self zoom] + 0.1];
}

- (IBAction)zoomOut:(id)sender {
  [self setZoom:[self zoom] - 0.1];
}

- (IBAction)actualSize:(id)sender {
  [self setZoom:1];
}

#pragma mark Navigation

- (BOOL)isOwn:(NSURL *)url {
  return [url.scheme isEqualToString:_address.scheme] && [url.host isEqualToString:_address.host] &&
         [url.port isEqual:_address.port];
}

/// Blob addresses carry the origin of the page that made them.
- (BOOL)isOwnBlob:(NSURL *)url {
  return [url.scheme isEqualToString:@"blob"] && [self isOwn:[NSURL URLWithString:url.resourceSpecifier]];
}

- (void)openExternally:(NSURL *)url {
  if ([@[ @"https", @"http", @"mailto" ] containsObject:url.scheme.lowercaseString]) {
    [NSWorkspace.sharedWorkspace openURL:url];
  }
}

- (void)webView:(WKWebView *)view
    decidePolicyForNavigationAction:(WKNavigationAction *)action
                    decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
  NSURL *url = action.request.URL;
  BOOL own = [self isOwn:url];
  if (action.shouldPerformDownload && (own || [self isOwnBlob:url])) {
    decide(WKNavigationActionPolicyDownload);
  } else if (own || [url.absoluteString isEqualToString:@"about:blank"]) {
    decide(WKNavigationActionPolicyAllow);
  } else {
    decide(WKNavigationActionPolicyCancel);
    if (action.navigationType == WKNavigationTypeLinkActivated) {
      [self openExternally:url];
    }
  }
}

- (void)webView:(WKWebView *)view
    decidePolicyForNavigationResponse:(WKNavigationResponse *)response
                      decisionHandler:(void (^)(WKNavigationResponsePolicy))decide {
  decide(response.canShowMIMEType ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyDownload);
}

#pragma mark Windows of the page

- (WKWebView *)webView:(WKWebView *)view
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)action
                    windowFeatures:(WKWindowFeatures *)features {
  NSURL *url = action.request.URL;
  if (url.absoluteString.length > 0 && ![self isOwn:url] && ![url.absoluteString isEqualToString:@"about:blank"]) {
    [self openExternally:url];
    return nil;
  }
  NSRect frame = NSMakeRect(0, 0, features.width.doubleValue ?: 640, features.height.doubleValue ?: 560);
  NSWindow *window = [self windowWithFrame:frame configuration:configuration];
  window.contentMinSize = NSMakeSize(240, 200);
  if (features.x != nil && features.y != nil) {
    // The page counts from the top of the first screen.
    CGFloat top = NSMaxY(NSScreen.screens.firstObject.frame) - features.y.doubleValue;
    [window setFrameTopLeftPoint:NSMakePoint(features.x.doubleValue, top)];
  } else {
    [window cascadeTopLeftFromPoint:[_window cascadeTopLeftFromPoint:NSZeroPoint]];
  }
  // Keeps the title bar reachable when a screen is gone since the last session.
  NSScreen *screen = window.screen ?: _window.screen ?: NSScreen.mainScreen;
  if (screen != nil) {
    [window setFrame:[window constrainFrameRect:window.frame toScreen:screen] display:NO];
  }
  [_detached addObject:window];
  [window makeKeyAndOrderFront:nil];
  return (WKWebView *)window.contentView;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
  if ([message.name isEqualToString:kFocus] && NSApp.active) {
    [message.webView.window makeKeyAndOrderFront:nil];
  }
}

#pragma mark Dialogs

- (void)webView:(WKWebView *)view
    runJavaScriptAlertPanelWithMessage:(NSString *)message
                      initiatedByFrame:(WKFrameInfo *)frame
                     completionHandler:(void (^)(void))done {
  NSAlert *alert = [[NSAlert alloc] init];
  alert.messageText = message;
  [alert addButtonWithTitle:NSLocalizedString(@"dialog.ok", nil)];
  [alert beginSheetModalForWindow:view.window
                completionHandler:^(NSModalResponse response) {
                  done();
                }];
}

- (void)webView:(WKWebView *)view
    runJavaScriptConfirmPanelWithMessage:(NSString *)message
                        initiatedByFrame:(WKFrameInfo *)frame
                       completionHandler:(void (^)(BOOL))done {
  NSAlert *alert = [[NSAlert alloc] init];
  alert.messageText = message;
  [alert addButtonWithTitle:NSLocalizedString(@"dialog.ok", nil)];
  [alert addButtonWithTitle:NSLocalizedString(@"dialog.cancel", nil)];
  [alert beginSheetModalForWindow:view.window
                completionHandler:^(NSModalResponse response) {
                  done(response == NSAlertFirstButtonReturn);
                }];
}

- (void)webView:(WKWebView *)view
    runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
              initiatedByFrame:(WKFrameInfo *)frame
             completionHandler:(void (^)(NSArray<NSURL *> *))done {
  NSOpenPanel *panel = [NSOpenPanel openPanel];
  panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
  panel.canChooseDirectories = parameters.allowsDirectories;
  panel.canChooseFiles = YES;
  [panel beginSheetModalForWindow:view.window
                completionHandler:^(NSModalResponse response) {
                  done(response == NSModalResponseOK ? panel.URLs : nil);
                }];
}

#pragma mark Downloads

- (void)webView:(WKWebView *)view navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
  download.delegate = self;
}

- (void)webView:(WKWebView *)view navigationResponse:(WKNavigationResponse *)response didBecomeDownload:(WKDownload *)download {
  download.delegate = self;
}

/// The page gives its data free after a few seconds, so they are stored first and the user chooses the place then.
- (void)download:(WKDownload *)download
    decideDestinationUsingResponse:(NSURLResponse *)response
                 suggestedFilename:(NSString *)name
                 completionHandler:(void (^)(NSURL *))decide {
  NSURL *folder = [[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES]
      URLByAppendingPathComponent:NSUUID.UUID.UUIDString
                      isDirectory:YES];
  if (![NSFileManager.defaultManager createDirectoryAtURL:folder withIntermediateDirectories:NO attributes:nil error:nil]) {
    decide(nil);
    return;
  }
  NSURL *file = [folder URLByAppendingPathComponent:name.lastPathComponent isDirectory:NO];
  [_downloads setObject:file forKey:download];
  decide(file);
}

- (void)downloadDidFinish:(WKDownload *)download {
  NSURL *file = [_downloads objectForKey:download];
  [_downloads removeObjectForKey:download];
  NSWindow *window = download.webView.window ?: _window;
  NSSavePanel *panel = [NSSavePanel savePanel];
  panel.nameFieldStringValue = file.lastPathComponent;
  panel.canCreateDirectories = YES;
  [panel beginSheetModalForWindow:window
                completionHandler:^(NSModalResponse response) {
                  if (response == NSModalResponseOK) {
                    // An atomic write also replaces a file and reaches other volumes.
                    NSError *error;
                    NSData *data = [NSData dataWithContentsOfURL:file options:NSDataReadingMappedIfSafe error:&error];
                    if (![data writeToURL:panel.URL options:NSDataWritingAtomic error:&error]) {
                      [panel orderOut:nil];
                      [[NSAlert alertWithError:error] beginSheetModalForWindow:window completionHandler:nil];
                    }
                  }
                  [NSFileManager.defaultManager removeItemAtURL:file.URLByDeletingLastPathComponent error:nil];
                }];
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(NSData *)data {
  NSURL *file = [_downloads objectForKey:download];
  [_downloads removeObjectForKey:download];
  if (file != nil) {
    [NSFileManager.defaultManager removeItemAtURL:file.URLByDeletingLastPathComponent error:nil];
  }
  [[NSAlert alertWithError:error] beginSheetModalForWindow:download.webView.window ?: _window completionHandler:nil];
}

@end
