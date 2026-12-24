// The macOS app: starts the bundled server and shows it in windows of its own.
#import <Cocoa/Cocoa.h>

#import "Browser.h"
#import "Server.h"
#ifdef LUCENA_SELFTEST
#import "tests/SelfTest.h"
#endif

@interface AppDelegate : NSObject <NSApplicationDelegate>
@end

@implementation AppDelegate {
  Server *_server;
  Browser *_browser;
}

static NSMenuItem *Add(NSMenu *menu, NSString *key, SEL action, NSString *shortcut) {
  return [menu addItemWithTitle:NSLocalizedString(key, nil) action:action keyEquivalent:shortcut];
}

static NSMenu *Submenu(NSMenu *bar, NSString *key) {
  NSMenu *menu = [[NSMenu alloc] initWithTitle:NSLocalizedString(key, nil)];
  [bar addItemWithTitle:@"" action:nil keyEquivalent:@""].submenu = menu;
  return menu;
}

- (void)buildMenu {
  NSMenu *bar = [[NSMenu alloc] init];

  NSMenu *app = Submenu(bar, @"menu.app");
  Add(app, @"menu.about", @selector(orderFrontStandardAboutPanel:), @"");
  [app addItem:NSMenuItem.separatorItem];
  NSMenu *services = [[NSMenu alloc] init];
  Add(app, @"menu.services", nil, @"").submenu = services;
  NSApp.servicesMenu = services;
  [app addItem:NSMenuItem.separatorItem];
  Add(app, @"menu.hide", @selector(hide:), @"h");
  Add(app, @"menu.hideOthers", @selector(hideOtherApplications:), @"h").keyEquivalentModifierMask =
      NSEventModifierFlagCommand | NSEventModifierFlagOption;
  Add(app, @"menu.showAll", @selector(unhideAllApplications:), @"");
  [app addItem:NSMenuItem.separatorItem];
  Add(app, @"menu.quit", @selector(terminate:), @"q");

  NSMenu *edit = Submenu(bar, @"menu.edit");
  Add(edit, @"menu.undo", NSSelectorFromString(@"undo:"), @"z");
  Add(edit, @"menu.redo", NSSelectorFromString(@"redo:"), @"Z");
  [edit addItem:NSMenuItem.separatorItem];
  Add(edit, @"menu.cut", @selector(cut:), @"x");
  Add(edit, @"menu.copy", @selector(copy:), @"c");
  Add(edit, @"menu.paste", @selector(paste:), @"v");
  Add(edit, @"menu.selectAll", @selector(selectAll:), @"a");

  NSMenu *view = Submenu(bar, @"menu.view");
  Add(view, @"menu.reload", @selector(reloadPage:), @"r").target = _browser;
  [view addItem:NSMenuItem.separatorItem];
  Add(view, @"menu.actualSize", @selector(actualSize:), @"0").target = _browser;
  Add(view, @"menu.zoomIn", @selector(zoomIn:), @"+").target = _browser;
  Add(view, @"menu.zoomOut", @selector(zoomOut:), @"-").target = _browser;
  [view addItem:NSMenuItem.separatorItem];
  Add(view, @"menu.fullScreen", @selector(toggleFullScreen:), @"f").keyEquivalentModifierMask =
      NSEventModifierFlagCommand | NSEventModifierFlagControl;

  NSMenu *window = Submenu(bar, @"menu.window");
  Add(window, @"menu.close", @selector(performClose:), @"w");
  Add(window, @"menu.minimise", @selector(performMiniaturize:), @"m");
  Add(window, @"menu.zoom", @selector(performZoom:), @"");
  [window addItem:NSMenuItem.separatorItem];
  Add(window, @"menu.front", @selector(arrangeInFront:), @"");
  NSApp.windowsMenu = window;

  NSMenu *help = Submenu(bar, @"menu.help");
  Add(help, @"menu.log", @selector(showLog:), @"").target = self;
  NSApp.helpMenu = help;

  NSApp.mainMenu = bar;
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  _browser = [[Browser alloc] init];
  [self buildMenu];
  [_browser.window makeKeyAndOrderFront:nil];
  _server = [[Server alloc] init];
  __weak AppDelegate *weakSelf = self;
  _server.onAddress = ^(NSURL *address) {
    AppDelegate *app = weakSelf;
    if (app != nil) {
      [app->_browser open:address];
    }
  };
  _server.onFailure = ^(NSString *reason) {
    // From the run loop: within a block of the main queue, quitting would wait forever for the page's answer.
    [weakSelf performSelector:@selector(serverFailed:) withObject:reason afterDelay:0];
  };
  [_server start];
#ifdef LUCENA_SELFTEST
  RunSelfTest(_browser, _server);
#endif
}

- (void)serverFailed:(NSString *)reason {
  NSAlert *alert = [[NSAlert alloc] init];
  alert.alertStyle = NSAlertStyleCritical;
  alert.messageText = NSLocalizedString(@"server.failed", nil);
  alert.informativeText = [NSString stringWithFormat:@"%@\n\n%@", reason, [self lastWords]];
  [alert addButtonWithTitle:NSLocalizedString(@"server.restart", nil)];
  [alert addButtonWithTitle:NSLocalizedString(@"menu.quit", nil)];
  [alert addButtonWithTitle:NSLocalizedString(@"menu.log", nil)];
  NSModalResponse answer = [alert runModal];
  if (answer == NSAlertFirstButtonReturn) {
    [_server start];
  } else {
    if (answer == NSAlertThirdButtonReturn) {
      [self showLog:nil];
    }
    [NSApp terminate:nil];
  }
}

/// The end of the log, where the server says why it stopped.
- (NSString *)lastWords {
  NSString *log = [NSString stringWithContentsOfURL:Server.logFile encoding:NSUTF8StringEncoding error:nil];
  NSString *text = [log stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  return [text componentsSeparatedByString:@"\n"].lastObject ?: @"";
}

- (void)showLog:(id)sender {
  [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[ Server.logFile ]];
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
  [_browser.window makeKeyAndOrderFront:nil];
  return YES;
}

- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app {
  return YES;
}

- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)app {
  [_browser leave:^(BOOL allowed) {
    // NSTerminateLater has to be returned first.
    dispatch_async(dispatch_get_main_queue(), ^{
      [app replyToApplicationShouldTerminate:allowed];
    });
  }];
  return NSTerminateLater;
}

- (void)applicationWillTerminate:(NSNotification *)notification {
  [_server stop];
}

@end

int main(void) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    AppDelegate *delegate = [[AppDelegate alloc] init];
    app.delegate = delegate;
    app.activationPolicy = NSApplicationActivationPolicyRegular;
    [app run];
  }
  return 0;
}
