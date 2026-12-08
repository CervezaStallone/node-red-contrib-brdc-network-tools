var helper = require('node-red-node-test-helper');
var discovery = require('../network-discovery.js');
var traceroute = require('../traceroute.js');
var should = require('should');
var fs = require('fs');
var os = require('os');
var path = require('path');

helper.init(require.resolve('node-red'));

describe('msg overrides and progress output (issue #5)', function () {
    this.timeout(20000);

    beforeEach(function (done) { helper.startServer(done); });
    afterEach(function (done) { helper.unload(); helper.stopServer(done); });

    function scan(config, input, check) {
        var flow = [
            Object.assign({ id: "n1", type: "network-discovery", timeout: 200, wires: [["report"], ["progress"]] }, config),
            { id: "report", type: "helper" },
            { id: "progress", type: "helper" }
        ];
        helper.load(discovery, flow, function () {
            var progress = [];
            helper.getNode("progress").on("input", function (msg) { progress.push(msg); });
            helper.getNode("report").on("input", function (msg) {
                setImmediate(check, msg, progress);
            });
            helper.getNode("n1").receive(input);
        });
    }

    it('uses msg.payload as subnet', function (done) {
        scan({ subnet: "127.0.0.9" }, { payload: "127.0.0.1" }, function (msg) {
            msg.payload.subnet.should.equal("127.0.0.1");
            done();
        });
    });

    it('ignores a timestamp payload', function (done) {
        scan({ subnet: "127.0.0.1" }, { payload: 1700000000000 }, function (msg) {
            msg.payload.subnet.should.equal("127.0.0.1");
            done();
        });
    });

    it('prefers msg.subnet over msg.payload and converts numeric strings', function (done) {
        scan({ subnet: "127.0.0.9" }, { subnet: "127.0.0.1", payload: "127.0.0.2", timeout: "500" }, function (msg) {
            msg.payload.subnet.should.equal("127.0.0.1");
            msg.payload.scanOptions.timeout.should.equal(500);
            done();
        });
    });

    it('sends nothing on output 2 by default', function (done) {
        scan({ subnet: "127.0.0.1" }, {}, function (msg, progress) {
            progress.should.have.length(0);
            done();
        });
    });

    it('sends each found host on output 2', function (done) {
        scan({ subnet: "127.0.0.1", progress: "found" }, { myProp: "keep" }, function (msg, progress) {
            progress.should.have.length(1);
            progress[0].topic.should.equal("network-discovery/found");
            progress[0].payload.ip.should.equal("127.0.0.1");
            progress[0].payload.alive.should.equal(true);
            progress[0].progress.should.eql({ scanned: 1, total: 1 });
            progress[0].myProp.should.equal("keep");
            done();
        });
    });

    it('sends failed hosts when msg.progress asks for them', function (done) {
        scan({ subnet: "192.0.2.1" }, { progress: "failed" }, function (msg, progress) {
            progress.should.have.length(1);
            progress[0].topic.should.equal("network-discovery/failed");
            progress[0].payload.alive.should.equal(false);
            done();
        });
    });

    it('rejects a msg.subnet that is not an IP, CIDR or range', function (done) {
        helper.load(discovery, [{ id: "n1", type: "network-discovery" }], function () {
            var n1 = helper.getNode("n1");
            n1.on("call:error", function (call) {
                call.firstArg.should.startWith("Invalid subnet");
                done();
            });
            n1.receive({ subnet: "-c99999" });
        });
    });

    it('rejects shell syntax in msg.subnet', function (done) {
        helper.load(discovery, [{ id: "n1", type: "network-discovery" }], function () {
            var n1 = helper.getNode("n1");
            n1.on("call:error", function (call) {
                call.firstArg.should.startWith("Invalid subnet");
                done();
            });
            n1.receive({ subnet: "127.0.0.1;touch${IFS}pwned" });
        });
    });

    it('does not run shell commands from a traceroute target', function (done) {
        var marker = path.join(os.tmpdir(), 'brdc-trace-' + process.pid);
        var flow = [
            { id: "n1", type: "traceroute", wires: [["out"], ["out"]] },
            { id: "out", type: "helper" }
        ];
        helper.load(traceroute, flow, function () {
            helper.getNode("out").on("input", function () {
                setImmediate(function () {
                    var created = fs.existsSync(marker);
                    fs.rmSync(marker, { force: true });
                    created.should.equal(false);
                    done();
                });
            });
            helper.getNode("n1").receive({ payload: "127.0.0.1; touch " + marker });
        });
    });
});
