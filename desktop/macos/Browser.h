#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

/// The windows with the web app: the main window and the ones the page opens for detached panels. Only the address
/// of the own server is ever loaded; web links go to the default browser.
@interface Browser : NSObject

@property(nonatomic, readonly) NSWindow *window;
@property(nonatomic, readonly) WKWebView *page;

/// Loads the app from this address, also instead of one that was shown before.
- (void)open:(NSURL *)address;
/// Lets the page save its state, as a browser does before it closes a tab. `answer` gets NO when the page objects,
/// for example during an import, and the user wants to stay.
- (void)leave:(void (^)(BOOL allowed))answer;

- (IBAction)reloadPage:(nullable id)sender;
- (IBAction)zoomIn:(nullable id)sender;
- (IBAction)zoomOut:(nullable id)sender;
- (IBAction)actualSize:(nullable id)sender;

@end

NS_ASSUME_NONNULL_END
