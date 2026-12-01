package com.vergiliusproject;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.introspector.BeanAccess;

import com.vergiliusproject.api.TypeLoader;
import com.vergiliusproject.api.TypeTreeBuilder;
import com.vergiliusproject.dto.Root;
import com.vergiliusproject.entities.Os;
import com.vergiliusproject.entities.Tdata;
import com.vergiliusproject.entities.Ttype;
import com.vergiliusproject.repos.OsRepository;
import com.vergiliusproject.repos.TtypeRepository;

/**
 * One-time fixture exporter for the Project Dante TypeScript port. Emits the
 * golden corpus as per-case JSON fixtures, one way: Java -> fixtures -> the TS
 * implementation under test. NEVER the reverse. Not part of CI — the output
 * is committed.
 *
 * Layers:
 *  - synthetic-decoder: the raw data.yml corpus per case (input to vergilize)
 *  - flat-renderer: FieldBuilder's rendered C per case (the renderer target)
 */
@DataJpaTest
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
public class FixtureExporterTest {

    @Autowired
    private OsRepository osRepository;

    @Autowired
    private TtypeRepository typeRepository;

    private static String stripTags(String s) {
        return s.replaceAll("(<.+?>)", "");
    }

    @Test
    void exportEnvelope() throws IOException {
        // Full-corpus envelope in the dante-pdb CLI record shape: every type
        // (unnamed included, name=null), kinds lowercased, bitfield names
        // parsed into bitfieldWidth, arrays carry dimensions, pointers carry
        // underlying_type, functions carry return+args inline. This is the
        // RENDERER's input (the graph-complete form the flat rows are not).
        Path outRoot = Paths.get("..", "shared", "test", "fixtures");
        Files.createDirectories(outRoot);

        try (var stream = FixtureExporterTest.class.getResourceAsStream("/FieldBuilderTest/data.yml")) {
            Yaml yaml = new Yaml();
            yaml.setBeanAccess(BeanAccess.FIELD);
            Root root = yaml.loadAs(stream, Root.class);

            List<Map<String, Object>> records = new ArrayList<>();
            for (Ttype t : root.getTypes()) {
                String name = t.getName();
                boolean unnamed = name == null || name.equals("__unnamed") || name.equals("<unnamed-tag>");
                String kind = t.getKind().toString().toLowerCase(java.util.Locale.US);
                if (kind.equals("function")) kind = "procedure"; // schema enum naming

                Map<String, Object> rec = new LinkedHashMap<>();
                rec.put("typeIndex", t.getId());
                rec.put("kind", kind);
                rec.put("name", unnamed ? null : name);
                rec.put("forwardDecl", false);
                rec.put("sizeof", t.getSizeof());
                rec.put("isConst", t.isIsConst());
                rec.put("isVolatile", t.isIsVolatile());
                rec.put("underlying_type", null);
                rec.put("fields", null);
                rec.put("data", new ArrayList<>());
                records.add(rec);

                List<Tdata> data = t.getData() == null ? List.of()
                        : Sorter.sortByOrdinal(new HashSet<>(t.getData()));
                if (data.isEmpty()) {
                    continue;
                }

                switch (t.getKind()) {
                    case POINTER -> rec.put("underlying_type", data.get(0).getId());
                    case ARRAY -> {
                        rec.put("underlying_type", data.get(0).getId());
                        rec.put("data", List.of(data.get(0).getOffset()));
                    }
                    case FUNCTION -> {
                        rec.put("underlying_type", data.get(0).getId()); // "return" row
                        List<Object> args = new ArrayList<>();
                        for (int i = 1; i < data.size(); i++) {
                            args.add(data.get(i).getId());
                        }
                        rec.put("data", args);
                    }
                    default -> {
                        // aggregate: member rows via a synthetic fieldlist record
                        rec.put("fields", t.getId() + 1000);
                        List<Map<String, Object>> rows = new ArrayList<>();
                        boolean isEnum = t.getKind() == Ttype.Kind.ENUM;
                        for (Tdata d : data) {
                            Map<String, Object> row = new LinkedHashMap<>();
                            String dname = d.getName();
                            if (dname != null && dname.contains(":") && !isEnum) {
                                int colon = dname.indexOf(':');
                                row.put("name", dname.substring(0, colon));
                                row.put("bitfieldWidth", Integer.parseInt(dname.substring(colon + 1).trim()));
                                row.put("storageOffset", d.getOffset());
                                // the bitfield's underlying type (ULONGLONG etc.)
                                row.put("typeIndex", d.getId());
                            } else {
                                row.put("name", dname);
                                if (isEnum) {
                                    row.put("value", String.valueOf(d.getOffset()));
                                } else {
                                    row.put("typeIndex", d.getId());
                                    row.put("offset", d.getOffset());
                                }
                            }
                            row.put("ordinal", d.getOrdinal());
                            rows.add(row);
                        }
                        Map<String, Object> fl = new LinkedHashMap<>();
                        fl.put("typeIndex", t.getId() + 1000);
                        fl.put("kind", "fieldlist");
                        fl.put("name", null);
                        fl.put("forwardDecl", false);
                        fl.put("sizeof", null);
                        fl.put("data", rows);
                        records.add(fl);
                    }
                }
            }

            Map<String, Object> envelope = new LinkedHashMap<>();
            envelope.put("schemaVersion", 1);
            envelope.put("pdbGuid", "00000000-0000-0000-0000-000000000000");
            envelope.put("pdbAge", 0);
            envelope.put("declaredTypeCount", records.size());
            envelope.put("records", records);
            envelope.put("publics", new ArrayList<>());
            Files.writeString(outRoot.resolve("corpus-envelope.json"),
                    toPrettyJson(envelope));
        }
    }

    @Test
    void exportFixtures() throws IOException {
        Path outRoot = Paths.get("..", "shared", "test", "fixtures");
        Files.createDirectories(outRoot.resolve("synthetic-decoder"));
        Files.createDirectories(outRoot.resolve("flat-renderer"));

        try (var stream = FixtureExporterTest.class.getResourceAsStream("/FieldBuilderTest/data.yml")) {
            Yaml yaml = new Yaml();
            yaml.setBeanAccess(BeanAccess.FIELD);
            Root root = yaml.loadAs(stream, Root.class);

            Os os = new Os();
            os.setFamilyName("TestFamily");
            os.setOsName("TestOS");
            os.setBuildnumber("0.0.0.9"); // distinct from the test suites' shared H2 context
            os.setArch("x64");
            os.setTimestamp(root.getTimestamp());

            var types = root.getTypes();
            types.forEach(type -> {
                type.setOpersys(os);
                if (type.getData() != null) {
                    type.getData().forEach(data -> data.setTtype(type));
                }
            });
            os.setTtypes(new HashSet<>(types));
            osRepository.save(os);

            List<Map<String, Object>> manifest = new ArrayList<>();

            // Every NAMED type in the corpus becomes a fixture case.
            for (Ttype type : types) {
                if (type.getName() == null || type.getName().isEmpty()) {
                    continue;
                }
                String caseName = type.getName();
                Map<String, Object> synthetic = new LinkedHashMap<>();
                synthetic.put("case", caseName);
                synthetic.put("typeName", type.getName());
                synthetic.put("typeIndex", type.getId());
                synthetic.put("kind", type.getKind().toString());
                synthetic.put("sizeof", type.getSizeof());
                synthetic.put("isConst", type.isIsConst());
                synthetic.put("isVolatile", type.isIsVolatile());
                List<Map<String, Object>> dataRows = new ArrayList<>();
                if (type.getData() != null) {
                    for (Tdata d : Sorter.sortByOrdinal(type.getData())) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        row.put("name", d.getName());
                        row.put("id", d.getId());
                        row.put("offset", d.getOffset());
                        row.put("ordinal", d.getOrdinal());
                        dataRows.add(row);
                    }
                }
                synthetic.put("data", dataRows);
                writeJson(outRoot.resolve("synthetic-decoder"), caseName, synthetic);

                // flat-renderer: the golden C output, HTML-stripped
                var found = typeRepository.findByNameAndOpersys(caseName, os);
                if (!found.isEmpty()) {
                    String rendered = FieldBuilder
                            .recursionProcessing(typeRepository, found.getFirst(), 0, 0, null, os)
                            .toString();
                    Map<String, Object> flat = new LinkedHashMap<>();
                    flat.put("case", caseName);
                    flat.put("cSource", stripTags(rendered));
                    writeJson(outRoot.resolve("flat-renderer"), caseName, flat);
                }

                manifest.add(Map.of(
                        "case", caseName,
                        "layers", List.of("synthetic-decoder", "flat-renderer")));
            }

            Files.writeString(outRoot.resolve("MANIFEST.json"),
                    toPrettyJson(manifest));
        }
    }

    private static void writeJson(Path dir, String caseName, Map<String, Object> value) throws IOException {
        Files.writeString(dir.resolve(caseName + ".json"), toPrettyJson(value));
    }

    private static String toPrettyJson(Object value) throws IOException {
        return new com.fasterxml.jackson.databind.ObjectMapper()
                .writerWithDefaultPrettyPrinter()
                .writeValueAsString(value) + "\n";
    }
}
