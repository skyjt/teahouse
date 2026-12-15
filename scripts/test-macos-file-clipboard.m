// Write Finder-style file URL items for the packaged desktop test.
#import <AppKit/AppKit.h>
#include <stdlib.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 3) return 2;
        NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:atoi(argv[1])];
        if (!app) return 1;
        [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];

        NSMutableArray<NSPasteboardItem *> *items = [NSMutableArray array];
        for (int i = 2; i < argc; i++) {
            NSString *path = [NSString stringWithUTF8String:argv[i]];
            NSPasteboardItem *item = [[NSPasteboardItem alloc] init];
            if (![item setString:[NSURL fileURLWithPath:path].absoluteString forType:NSPasteboardTypeFileURL]) return 1;
            [items addObject:item];
        }
        NSPasteboard *board = [NSPasteboard generalPasteboard];
        [board clearContents];
        if (![board writeObjects:items]) return 1;
        NSArray<NSPasteboardItem *> *actual = board.pasteboardItems;
        if (actual.count != items.count) return 1;
        for (NSUInteger i = 0; i < actual.count; i++) {
            NSString *url = [actual[i] stringForType:NSPasteboardTypeFileURL];
            if (![url isEqualToString:[items[i] stringForType:NSPasteboardTypeFileURL]]) return 1;
        }
    }
    return 0;
}
